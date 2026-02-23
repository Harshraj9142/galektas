'use client'
import PlayerPanel from '@/components/player-panel'
import useSWR from 'swr'
import { animated, useSpring, to } from '@react-spring/web'
import stateFetcher from '@/fetcher/state'
import { useEffect, useState } from 'react'
import useLocalStorageState from 'use-local-storage-state'
import classNames from 'classnames'
import { useGameRoom } from '@/hooks/use-game-room'
import BottomController from './bottom-controller'
import NavigationToolbar from '@/components/navigation-toolbar'
import RoundResult from '@/components/round-result'
import GlobalTips from '@/components/global-tips'
import GameInfo from '@/components/game-info'
import PlayingCard from '@/components/cards'
import HoleCards from '@/components/hole-cards'
import PhaseActionOverlay from '@/components/phase-action-overlay'

export default function GameRoom({ gameId, token }) {
  const [userInfo] = useLocalStorageState('userinfo')

  const { data: gameRoom } = useSWR('local:gameRoom', stateFetcher)
  const { data: tabledChips } = useSWR('local:tabledChips', stateFetcher)
  const { data: communityCards } = useSWR('local:communityCards', stateFetcher)

  const gameServer = useGameRoom(gameId, token)

  // Hole cards are set by PhaseActionOverlay after the player commits
  // and persist for the rest of the hand (used in showdown)
  const [myHoleCards, setMyHoleCards] = useState(null)

  // Only reveal cards once we're past the committing phase
  const phaseNum = gameRoom?.phaseNum ?? 0
  const cardsRevealed = phaseNum >= 4 // PreFlop and beyond

  return (
    <>
      <div className='hidden scale-[0.975]' />
      <div
        className='game-panel transition-transform relative w-[1280px] h-[720px] m-20 mx-auto bg-[url("/bg-3.jpg")] select-none rounded-3xl overflow-hidden shadow-[0_0_20px_rgba(0,0,0,0.8)]'
        onTransitionEnd={e => {
          e.target.classList.remove('scale-[0.975]')
        }}
      >
        <NavigationToolbar />
        <GameInfo />

        {/* Community Cards — Center of Table */}
        <CommunityCardsDisplay cards={communityCards} phase={gameRoom?.phase} />

        {/* Player's own hole cards — bottom center */}
        <div className='absolute bottom-24 left-1/2 -translate-x-1/2 z-10'>
          <HoleCards
            cards={myHoleCards ? [myHoleCards.card1, myHoleCards.card2] : []}
            revealed={cardsRevealed && !!myHoleCards}
          />
        </div>

        <BottomController />
        <PlayerPanel />

        {/* Pot chips display */}
        <div className='chips-tabled-panel absolute top-[170px] left-1/2 w-[220px] h-[60px] -translate-x-1/2 pointer-events-none'>
          <div className='flex items-center justify-center h-full'>
            {tabledChips?.map?.(({ from, to: posTo, value, colorIndex }, index) =>
              <ValuedChips key={`table_chips_${index}`} from={from} to={posTo} value={value} colorIndex={colorIndex} />
            )}
          </div>
        </div>

        {/* Phase-aware ZK action overlay (Shuffle / Commit / Showdown) */}
        <PhaseActionOverlay
          gameId={gameId}
          myHoleCards={myHoleCards}
          setMyHoleCards={setMyHoleCards}
        />
      </div>
      <RoundResult />
      <GlobalTips />
    </>
  )
}


/**
 * Community Cards Display — 5 cards in the center of the table (Hold'em)
 */
function CommunityCardsDisplay({ cards = [], phase = 'Waiting' }) {
  // Map display phase labels to number of revealed community cards
  const revealCount = {
    'Waiting': 0,
    'Shuffle (P1)': 0,
    'Shuffle (P2)': 0,
    'Committing': 0,
    'PreFlop': 0,
    'Flop': 3,
    'Turn': 4,
    'River': 5,
    'Showdown': 5,
    'Complete': 5,
    'TimedOut': 0,
  }[phase] || 0

  return (
    <div className='absolute top-[240px] left-1/2 -translate-x-1/2 flex gap-2 z-10'>
      {/* Phase label */}
      {phase && phase !== 'Waiting' && (
        <div className='absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap'>
          <div className='text-sm font-black text-[#fdda24] px-3 py-1 rounded-full bg-black/40 border border-[#fdda24]/30'>
            {phase}
          </div>
        </div>
      )}

      {[0, 1, 2, 3, 4].map((index) => {
        const card = cards?.[index]
        const isRevealed = index < revealCount && card

        return (
          <div key={index} className={classNames(
            'transition-all duration-500',
            isRevealed ? 'opacity-100 translate-y-0' : 'opacity-60 translate-y-1'
          )}>
            <div className='scale-[0.65] origin-top-left'>
              <PlayingCard value={isRevealed ? card : undefined} back='back0' />
            </div>
          </div>
        )
      })}
    </div>
  )
}


function ValuedChips({
  value = '',
  from = { x: 0, y: 0 },
  to: positionTo = { x: 0, y: 0 },
  colorIndex = 0,
}) {
  const styles = useSpring(
    {
      from: { x: from.x, y: from.y },
      to: { x: positionTo.x, y: positionTo.y },
      duration: 10000,
    }
  )

  return (
    <animated.div className='absolute w-12 h-12' style={{ transform: to([styles.x, styles.y], (x, y) => `translate(${x}px,${y}px`) }}>
      <div className='absolute inset-0 bg-black/60 rounded-full blur-[2px] translate-y-0.5' />
      <animated.div className={
        classNames(
          'absolute inset-0 bg-cover bg-no-repeat bg-[url("/chips-blank-2.png")] flex items-center justify-center font-black text-white',
          value < 1000 ? 'text-base' : 'text-xs',
        )
      } style={{ transform: to(styles.x, x => `rotate(${x * 2}deg)`), backgroundImage: `url("/chips-blank-${colorIndex + 1}.png")` }}>{value}</animated.div>
    </animated.div>
  )
}