import stateFetcher from '@/fetcher/state'
import useSWR from 'swr'
import Player from './player'
import useLocalStorageState from 'use-local-storage-state'

/**
 * PlayerPanel — Heads-up Texas Hold'em (2 players only)
 * Current player at bottom, opponent at top
 */
export default function PlayerPanel() {
  const { data: gamePlayersCard } = useSWR('local:gamePlayersCard', stateFetcher)
  const { data: gamePlayerInfo } = useSWR('local:gamePlayerInfo', stateFetcher)
  const { data: gameUsers } = useSWR('local:gameUsers', stateFetcher)
  const { data: gameCountdown } = useSWR('local:gameCountdown', stateFetcher)
  const [userInfo] = useLocalStorageState('userinfo')

  const opponent = gameUsers?.find(u => u.userId !== userInfo?.address)
  const currentPlayer = gameUsers?.find(u => u.userId === userInfo?.address)

  return (
    <div className='relative'>
      {/* Current player — bottom center */}
      <Player
        avatar={1}
        style={{ left: 400, top: 470 }}
        user={currentPlayer || {}}
        isCurrentPlayer={true}
        cards={gamePlayersCard?.[currentPlayer?.userId]}
      />

      {/* Opponent — top center */}
      <Player
        avatar={2}
        style={{ right: 300, top: 50 }}
        user={opponent || {}}
        isCurrentPlayer={false}
        cards={gamePlayersCard?.[opponent?.userId]}
        rightSide
      />
    </div>
  )
}
