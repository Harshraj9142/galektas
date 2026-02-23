'use client'
import { useCallback, useState } from 'react'
import classNames from 'classnames'
import { useRouter } from 'next/navigation'
import useLocalStorageState from 'use-local-storage-state'
import StyledButton from '@/components/styled-button'
import NavigationToolbar from '@/components/navigation-toolbar'
import ShareLink from '@/components/share-link'
import WithSignined from './with-signin'
import { startGame } from '@/lib/stellar'

export default function CreateGamePage() {
  const router = useRouter()
  const [buyIn, setBuyIn] = useState(1000)
  const [smallBlind, setSmallBlind] = useState(10)
  const [bigBlind, setBigBlind] = useState(20)
  const [opponentAddress, setOpponentAddress] = useState('')
  const [coLoading, setCoLoading] = useState(false)
  const [gameId, setGameId] = useState(null)
  const [error, setError] = useState(null)

  return (
    <WithSignined>{
      userInfo => (
        <>
          <div className='bg-white w-[1280px] h-[720px] overflow-hidden mx-auto my-8 px-4 py-2 rounded-lg bg-cover bg-[url("/bg-2.jpg")] relative shadow-[0_0_20px_rgba(0,0,0,0.8)]'>
            <div className='absolute inset-0 bg-no-repeat bg-[url("/table-1.png")]'></div>
            <div className='absolute left-8 -right-8 top-14 -bottom-14 bg-no-repeat bg-[url("/dealer.png")] transform-gpu'>
              <div className='absolute -left-8 right-8 -top-14 bottom-14 bg-no-repeat bg-[url("/card-0.png")] animate-floating'></div>
            </div>
            <div className='absolute top-0 left-1/2 right-0 bottom-0 pr-10 pt-20'>
              <NavigationToolbar />
              <div className='text-white font-black text-right text-5xl [text-shadow:0_2px_8px_rgba(0,0,0,0.6)]'>
                ZK POKER
              </div>
              <div className='text-white font-bold text-right text-sm mt-1 opacity-80'>
                Trustless Texas Hold'em on Stellar
              </div>

              <div className='text-right mt-6'>
                {/* Opponent Address */}
                <div className='flex gap-4 my-4 items-center'>
                  <div className='text-white font-black text-right w-32 text-sm'>OPPONENT</div>
                  <div className='flex-1'>
                    <input
                      type='text'
                      value={opponentAddress}
                      onChange={(e) => setOpponentAddress(e.target.value.trim())}
                      placeholder='G... (Stellar address)'
                      className='w-full px-3 py-2 rounded-lg bg-black/40 text-white border border-white/20 text-sm placeholder-white/30 focus:outline-none focus:border-[#fdda24]'
                    />
                  </div>
                </div>

                {/* Buy-In */}
                <div className='flex gap-4 my-4 items-center'>
                  <div className='text-white font-black text-right w-32 text-sm'>BUY-IN</div>
                  <div className='flex-1'>
                    <MyRange min={100} max={10000} value={buyIn} onChange={setBuyIn} className='bg-[url("/range-icon.png")]' />
                  </div>
                  <div className='bg-black/20 text-white rounded-full w-16 h-6 px-2 text-right text-sm flex items-center justify-end'>{buyIn}</div>
                </div>

                {/* Small Blind */}
                <div className='flex gap-4 my-4 items-center'>
                  <div className='text-white font-black text-right w-32 text-sm'>SMALL BLIND</div>
                  <div className='flex-1'>
                    <MyRange min={1} max={100} value={smallBlind} onChange={setSmallBlind} className='bg-[url("/range-icon.png")]' />
                  </div>
                  <div className='bg-black/20 text-white rounded-full w-16 h-6 px-2 text-right text-sm flex items-center justify-end'>{smallBlind}</div>
                </div>

                {/* Big Blind */}
                <div className='flex gap-4 my-4 items-center'>
                  <div className='text-white font-black text-right w-32 text-sm'>BIG BLIND</div>
                  <div className='flex-1'>
                    <MyRange min={2} max={200} value={bigBlind} onChange={setBigBlind} className='bg-[url("/range-icon2.png")]' />
                  </div>
                  <div className='bg-black/20 text-white rounded-full w-16 h-6 px-2 text-right text-sm flex items-center justify-end'>{bigBlind}</div>
                </div>

                {error && (
                  <div className='text-red-400 text-sm font-semibold bg-black/40 rounded-lg px-4 py-2 my-3 inline-block'>
                    {error}
                  </div>
                )}

                <StyledButton className='text-lg bg-[#00b69a] mt-4'
                  disabled={coLoading || !opponentAddress}
                  onClick={async () => {
                    setCoLoading(true)
                    setError(null)
                    try {
                      const wallet = { publicKey: userInfo.address }
                      // Generate a random session ID
                      const sessionId = Math.floor(Math.random() * 0xFFFFFFFF) >>> 0 || 1

                      await startGame(
                        wallet,
                        sessionId,
                        opponentAddress,
                        buyIn,
                        buyIn, // opponent gets same buy-in
                        smallBlind,
                        bigBlind,
                      )

                      setGameId(sessionId)
                    } catch (err) {
                      console.error('Create game error:', err)
                      setError(err.message || 'Failed to create game')
                    } finally {
                      setCoLoading(false)
                    }
                  }}
                >
                  {coLoading ? 'CREATING...' : 'CREATE GAME'}
                </StyledButton>
              </div>
            </div>
          </div>

          {coLoading && <div className='fixed top-0 left-0 w-screen h-screen bg-black/50 z-50 flex justify-center items-center'>
            <div>
              <div className='text-center text-white'>
                <div className='inline-block w-40 h-40 bg-no-repeat bg-center bg-[url("/loading-icon.png")]'>
                  <div className='w-40 h-40 bg-no-repeat bg-center bg-[url("/loading-icon-fg.png")] animate-[spin_1.6s_linear_infinite]'></div>
                </div>
                <p className='text-2xl font-black my-8'>Creating on-chain game...</p>
                <p>Submitting transaction to Stellar Testnet</p>
                <p>This should take ~5 seconds</p>
                <StyledButton className='bg-[#ff9000] m-8' roundedStyle='rounded-full' onClick={() => { setCoLoading(false) }}>
                  <div className='text-2xl'>CANCEL</div>
                </StyledButton>
              </div>
            </div>
          </div>}
          {gameId && <ShareLink link={`/game?gameId=${gameId}`} />}
        </>
      )
    }</WithSignined>
  )
}


function MyRange({
  min = 1, max, className, step = 1, value,
  onChange = () => { }
}) {
  const inputRef = useCallback(node => {
    if (node) {
      const v = (node.value - node.min) / (node.max - node.min)
      const valueEl = node.previousElementSibling
      if (valueEl) valueEl.style.width = v * 100 + '%'
    }
  }, [])

  const changeHandle = useCallback(({ target }) => {
    const { min, max, value } = target
    const v = (value - min) / (max - min)
    const valueEl = target.closest('.range-container')?.querySelector('.range-fill')
    if (valueEl) valueEl.style.width = v * 100 + '%'
    onChange(Number(value))
  }, [onChange])

  const pct = ((value - min) / (max - min)) * 100

  return (
    <div className='range-container w-full relative h-4 select-none cursor-pointer translate-y-1'>
      <div className='absolute inset-0 bg-black/30 rounded-full shadow-[inset_0_0_10px_0_rgba(0,0,0,.8)]'>
        <div className='range-fill absolute top-0.5 bottom-0.5 left-0.5 bg-gradient-to-b from-[#fad000] to-[#f49d00] rounded-full' style={{ width: `${pct}%` }}>
          <div className='absolute right-0 top-1/2 w-0 h-0'>
            <div className={classNames('w-10 h-10 -translate-x-1/2 -translate-y-1/2 bg-no-repeat bg-center', className)}></div>
          </div>
        </div>
      </div>
      <input className='w-full h-full relative opacity-0'
        ref={inputRef}
        onChange={changeHandle}
        type='range' step={step} min={min} max={max} value={value}
      />
    </div>
  )
}