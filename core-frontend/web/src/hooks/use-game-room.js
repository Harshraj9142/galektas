/**
 * Game room hook — replaces WebSocket with Soroban contract polling
 * 
 * Instead of a WebSocket connection to a game server, we poll the
 * on-chain GameState at a regular interval and map it to the same
 * SWR state keys the UI components already expect.
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import useLocalStorageState from 'use-local-storage-state'
import { useSearchParams } from 'next/navigation'
import stateFetcher from '@/fetcher/state'
import { mutate } from 'swr'
import {
  getGame,
  fold,
  call,
  check,
  bet,
  submitShowdown,
  claimTimeout,
} from '@/lib/stellar'

const POLL_INTERVAL = 4000 // 4 seconds

// Phase mapping from contract Phase enum to display labels
const PHASE_MAP = {
  0: 'Waiting',
  1: 'Shuffle (P1)',
  2: 'Shuffle (P2)',
  3: 'Committing',
  4: 'PreFlop',
  5: 'Flop',
  6: 'Turn',
  7: 'River',
  8: 'Showdown',
  9: 'Complete',
  10: 'TimedOut',
}

function mapContractStateToRoom(game) {
  if (!game) return null
  // Contract uses `state` (Phase enum), not `phase`
  const phaseNum = typeof game.state === 'number' ? game.state : 0

  // Combine community_values + community_suits into card display format
  const communityCards = []
  if (game.community_values?.length > 0) {
    for (let i = 0; i < game.community_values.length; i++) {
      // Encode as (value * 10 + suit + 1) to match card sprite mapping
      const value = game.community_values[i]
      const suit = game.community_suits?.[i] || 0
      communityCards.push((value) * 10 + suit + 1)
    }
  }

  return {
    gameId: game.session_id,
    state: phaseNum >= 4 ? 1 : 0, // 0=waiting/setup, 1=playing (PreFlop+)
    phase: PHASE_MAP[phaseNum] || 'Unknown',
    phaseNum,
    lowBetChips: game.small_blind,
    topBetChips: game.big_blind,
    pot: game.pot,
    mainPot: game.main_pot,
    sidePot: game.side_pot,
    currRound: game.round_id || 1,
    totalRounds: 1,
    minimum: 2,
    currentTurn: game.current_turn, // 1 or 2
    communityCards,
    lastAction: game.last_action_ledger,
    dealer: game.dealer,
  }
}

function mapContractStateToUsers(game, myAddress) {
  if (!game) return []
  const isPlayer1 = game.player1 === myAddress

  // phaseNum declared first to avoid TDZ ReferenceError
  const phaseNum = typeof game.state === 'number' ? game.state : 0

  const player1 = {
    userId: game.player1,
    address: game.player1,
    location: 0,
    accountBetChips: game.player1_chips,
    totalBetChips: game.player1_bet,
    state: phaseNum >= 4 ? 2 : (phaseNum >= 1 ? 1 : 0), // 0=joined, 1=ready, 2=playing
    isBanker: game.dealer === 1,
    isLookCard: false,
    headPic: 1,
  }

  const player2 = {
    userId: game.player2,
    address: game.player2,
    location: 1,
    accountBetChips: game.player2_chips,
    totalBetChips: game.player2_bet,
    state: phaseNum >= 4 ? 2 : (phaseNum >= 1 ? 1 : 0),
    isBanker: game.dealer === 2,
    isLookCard: false,
    headPic: 2,
  }

  // Return in order: current player first
  return isPlayer1 ? [player1, player2] : [player2, player1]
}

export function useGameRoom(gameId, token) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const intervalRef = useRef(null)
  const [userInfo] = useLocalStorageState('userinfo')

  const poll = useCallback(async () => {
    if (!gameId) return
    try {
      const game = await getGame(parseInt(gameId))
      if (game) {
        const room = mapContractStateToRoom(game)
        const users = mapContractStateToUsers(game, userInfo?.address)
        const currentPlayer = users[0] || null

        // Update SWR state stores
        stateFetcher('local:gameRoom', room).then(() => mutate('local:gameRoom'))
        stateFetcher('local:gameUsers', users).then(() => mutate('local:gameUsers'))
        stateFetcher('local:gamePlayerInfo', {
          ...currentPlayer,
          location: 0,
        }).then(() => mutate('local:gamePlayerInfo'))

        // Map community cards
        if (game.community_cards?.length > 0) {
          stateFetcher('local:communityCards', game.community_cards).then(() => mutate('local:communityCards'))
        }

        // Set current bet info
        stateFetcher('local:gameCurrentBetChips', Math.max(game.player1_bet, game.player2_bet)).then(() => mutate('local:gameCurrentBetChips'))

        // Determine whose turn it is
        const isMyTurn = (game.current_turn === 1 && game.player1 === userInfo?.address) ||
          (game.current_turn === 2 && game.player2 === userInfo?.address)
        if (isMyTurn) {
          stateFetcher('local:gameCountdown', {
            userId: userInfo?.address,
            countdownSecond: 30,
            totalSecond: 30,
            betChips: Math.max(game.player1_bet, game.player2_bet),
            startTime: Date.now(),
            endTime: Date.now() + 30000,
          }).then(() => mutate('local:gameCountdown'))
        } else {
          stateFetcher('local:gameCountdown', {}).then(() => mutate('local:gameCountdown'))
        }

        setData({
          msgType: 0,
          room,
          users,
          event: null,
        })
      }
    } catch (err) {
      console.error('Poll error:', err)
      setError(err)
    }
  }, [gameId, userInfo?.address])

  useEffect(() => {
    if (gameId) {
      poll() // Initial fetch
      intervalRef.current = setInterval(poll, POLL_INTERVAL)
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [gameId, poll])

  // Contract action sender (replaces WebSocket send)
  const send = useCallback(async (payload) => {
    if (!userInfo?.address) return
    const wallet = { publicKey: userInfo.address }
    const sessionId = parseInt(gameId)

    try {
      switch (payload.type) {
        case 3: // FOLD
          await fold(wallet, sessionId)
          break
        case 4: // BET/RAISE
          if (payload.betChips) {
            await bet(wallet, sessionId, payload.betChips)
          }
          break
        case 'call':
          await call(wallet, sessionId)
          break
        case 'check':
          await check(wallet, sessionId)
          break
        case 'showdown':
          if (payload.holeCards && payload.proof) {
            await submitShowdown(wallet, sessionId, payload.holeCards, payload.proof)
          }
          break
        case 'timeout':
          await claimTimeout(wallet, sessionId)
          break
        default:
          console.warn('Unknown action type:', payload.type)
      }
      // Re-poll after action
      setTimeout(poll, 1500)
    } catch (err) {
      console.error('Contract action failed:', err)
      stateFetcher('local:gameMessages', [`Error: ${err.message}`]).then(() => mutate('local:gameMessages'))
    }
  }, [gameId, userInfo?.address, poll])

  return { data, error, send }
}

export function useCurrentGameRoom() {
  const [userInfo] = useLocalStorageState('userinfo')
  const gameId = useSearchParams().get('gameId')

  return useGameRoom(gameId, userInfo?.token)
}