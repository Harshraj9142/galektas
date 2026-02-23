import StyledButton from '@/components/styled-button'
import useSWR, { mutate } from 'swr'
import stateFetcher from '@/fetcher/state'
import { useState, useCallback } from 'react'
import classNames from 'classnames'
import { useCurrentGameRoom } from '@/hooks/use-game-room'

export default function BottomController() {
  const gameServer = useCurrentGameRoom()

  const { data: gameRoom } = useSWR('local:gameRoom', stateFetcher)
  const { data: gamePlayerInfo } = useSWR('local:gamePlayerInfo', stateFetcher)
  const { data: gameCountdown } = useSWR('local:gameCountdown', stateFetcher)
  const { data: gameCurrentBetChips } = useSWR('local:gameCurrentBetChips', stateFetcher)

  const [raiseAmount, setRaiseAmount] = useState(0)
  const [showRaisePanel, setShowRaisePanel] = useState(false)

  const isMyTurn = gameCountdown && gamePlayerInfo && gameCountdown.userId === gamePlayerInfo.userId
  const isPlaying = gameRoom?.state === 1 && gamePlayerInfo?.state === 2
  const myBet = gamePlayerInfo?.totalBetChips || 0
  const opponentBet = gameCurrentBetChips || 0
  const callAmount = opponentBet - myBet
  const canCheck = callAmount <= 0
  const myChips = gamePlayerInfo?.accountBetChips || 0
  const minRaise = opponentBet * 2 || gameRoom?.lowBetChips || 10

  return (
    <>
      <div className='absolute left-2 bottom-2 right-2 flex gap-2 items-center justify-center'>
        {/* FOLD */}
        <div>
          <StyledButton className='bg-red-600'
            disabled={!isPlaying}
            onClick={() => {
              gameServer.send({ type: 3 })
            }}
          ><div className='h-10 inline-flex items-center px-4'>FOLD</div></StyledButton>
        </div>

        {/* CHECK */}
        {canCheck && (
          <div>
            <StyledButton className='bg-[rgb(1,145,186)]'
              disabled={!isMyTurn}
              onClick={() => {
                gameServer.send({ type: 'check' })
              }}
            ><div className='h-10 inline-flex items-center px-4'>CHECK</div></StyledButton>
          </div>
        )}

        {/* CALL */}
        {!canCheck && (
          <div>
            <StyledButton className='bg-[#00bb5c]'
              disabled={!isMyTurn}
              onClick={() => {
                gameServer.send({ type: 'call' })
              }}
            ><div className='h-10 inline-flex items-center px-4'>CALL {callAmount > 0 ? `: ${callAmount}` : ''}</div></StyledButton>
          </div>
        )}

        {/* RAISE */}
        <div>
          <StyledButton className={classNames('bg-[rgb(255,150,0)] transition-transform', showRaisePanel ? 'translate-y-20' : 'translate-y-0')}
            onClick={() => setShowRaisePanel(true)}
            disabled={!isMyTurn}
          ><div className='h-10 inline-flex items-center px-4'>RAISE</div></StyledButton>
        </div>

        {/* ALL IN */}
        <div>
          <StyledButton className='bg-purple-600'
            disabled={!isMyTurn || myChips <= 0}
            onClick={() => {
              gameServer.send({ type: 4, betChips: myChips })
            }}
          ><div className='h-10 inline-flex items-center px-4'>ALL IN</div></StyledButton>
        </div>
      </div>

      {/* Raise panel */}
      <div className={classNames(
        'absolute bottom-0 left-0 right-0 pb-20 px-8 transition-transform bg-gradient-to-t from-black/80 to-transparent',
        showRaisePanel ? 'translate-y-0 pointer-events-auto' : 'translate-y-32 pointer-events-none opacity-0'
      )}>
        <div className='flex items-center justify-center gap-4'>
          <div className='text-white font-black text-sm'>RAISE TO:</div>
          <input
            type='range'
            min={minRaise}
            max={myChips}
            value={raiseAmount || minRaise}
            onChange={(e) => setRaiseAmount(Number(e.target.value))}
            className='w-48 accent-[#fdda24]'
          />
          <div className='bg-black/40 text-[#fdda24] font-black rounded-full px-4 py-1 text-lg min-w-[80px] text-center'>
            {raiseAmount || minRaise}
          </div>
          <StyledButton className='bg-[#00b69a]'
            onClick={() => {
              gameServer.send({ type: 4, betChips: raiseAmount || minRaise })
              setShowRaisePanel(false)
            }}
          ><div className='h-8 inline-flex items-center px-4'>CONFIRM</div></StyledButton>
          <div className='cursor-pointer text-white/60 hover:text-white font-black text-xl'
            onClick={() => setShowRaisePanel(false)}
          >✕</div>
        </div>
      </div>
    </>
  )
}