import useSWR from 'swr'
import stateFetcher from '@/fetcher/state'

/**
 * GameInfo — displays phase, pot, and blind info for Texas Hold'em
 */
export default function GameInfo() {
  const { data: gameRoom } = useSWR('local:gameRoom', stateFetcher)
  const { data: tabledChips } = useSWR('local:tabledChips', stateFetcher)

  const pot = gameRoom?.pot || 0
  const phase = gameRoom?.phase || 'Waiting'

  return (
    <div className='absolute top-0 w-full font-bold text-gray-700 left-0 text-center z-20'>
      <div className='relative inline-flex items-center border-2 rounded-br-lg bg-gradient-to-b from-white/10 to-transparent rounded-bl-lg shadow-[inset_0_1px_1px_rgba(255,255,255,.2),0_0_16px_rgba(0,0,0,.8)] border-[rgb(63,23,24)] bg-no-repeat bg-[#6c322a]'>
        <div className='py-1.5 px-3 border-r border-black/20 shadow-[1px_0_0_rgba(255,255,255,.2)] text-[#e59f95] text-sm'>
          SB: {gameRoom?.lowBetChips || '-'}
        </div>
        <div className='py-1.5 px-3 border-r border-black/20 shadow-[1px_0_0_rgba(255,255,255,.2)] text-[#e59f95] text-sm'>
          BB: {gameRoom?.topBetChips || '-'}
        </div>
        <div className='relative text-[#ffea00] whitespace-nowrap flex py-1 pr-1 pl-11
          before:absolute before:left-2 before:top-0 before:w-9 before:bg-no-repeat before:h-9 before:bg-[length:auto_75%] before:bg-[center_left_3px] before:bg-[url("/chips-icon.png")]
        '>
          {
            pot.toString().padStart(4, '0').split('').map((c, i) => {
              return <div key={`c_${i}`} className='px-1 py-px rounded bg-[#4a2823] m-px shadow-[inset_0_0_4px_rgba(0,0,0,.6),0_1px_1px_rgba(255,255,255,.1)]'>{c}</div>
            })
          }
        </div>
      </div>
      <div className='mt-2 flex relative justify-center items-center'>
        <div className='relative rounded-full bg-black/40 border border-black/40
        shadow-[inset_0_0_4px_rgba(0,0,0,.6),0_1px_0_rgba(255,255,255,.4)] overflow-hidden min-h-[18px] min-w-[100px]'>
          <span className='relative px-6 py-1 flex items-center justify-center text-sm text-white font-black'>
            {phase}
          </span>
        </div>
      </div>
    </div>
  )
}