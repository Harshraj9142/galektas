'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import useLocalStorageState from 'use-local-storage-state'
import StyledButton from '@/components/styled-button'
import NavigationToolbar from '@/components/navigation-toolbar'
import WithSignined from '@/app/with-signin'

export default function JoinGamePage() {
    const router = useRouter()
    const [sessionId, setSessionId] = useState('')
    const [error, setError] = useState(null)
    const [joining, setJoining] = useState(false)

    const handleJoin = (userInfo) => {
        const id = sessionId.trim()
        if (!id || isNaN(Number(id))) {
            setError('Please enter a valid numeric Session ID')
            return
        }
        setJoining(true)
        setError(null)
        // Navigate straight to the game room — the contract already has the game state
        router.push(`/game?gameId=${id}`)
    }

    return (
        <WithSignined>
            {(userInfo) => (
                <div className='bg-white w-[1280px] h-[720px] overflow-hidden mx-auto my-8 px-4 py-2 rounded-lg bg-cover bg-[url("/bg-2.jpg")] relative shadow-[0_0_20px_rgba(0,0,0,0.8)]'>
                    <div className='absolute inset-0 bg-no-repeat bg-[url("/table-1.png")]' />
                    <div className='absolute left-8 -right-8 top-14 -bottom-14 bg-no-repeat bg-[url("/dealer.png")] transform-gpu'>
                        <div className='absolute -left-8 right-8 -top-14 bottom-14 bg-no-repeat bg-[url("/card-0.png")] animate-floating' />
                    </div>

                    <div className='absolute top-0 left-1/2 right-0 bottom-0 pr-10 pt-20'>
                        <NavigationToolbar />
                        <div className='text-white font-black text-right text-5xl [text-shadow:0_2px_8px_rgba(0,0,0,0.6)]'>
                            JOIN GAME
                        </div>
                        <div className='text-white font-bold text-right text-sm mt-1 opacity-80'>
                            Enter a Session ID shared by your opponent
                        </div>

                        <div className='text-right mt-8'>
                            {/* Session ID input */}
                            <div className='flex gap-4 my-4 items-center'>
                                <div className='text-white font-black text-right w-32 text-sm'>SESSION ID</div>
                                <div className='flex-1'>
                                    <input
                                        type='text'
                                        value={sessionId}
                                        onChange={(e) => setSessionId(e.target.value.trim())}
                                        placeholder='e.g. 3948271650'
                                        className='w-full px-3 py-2 rounded-lg bg-black/40 text-white border border-white/20
                               text-sm placeholder-white/30 focus:outline-none focus:border-[#fdda24]'
                                    />
                                </div>
                            </div>

                            {error && (
                                <div className='text-red-400 text-sm font-semibold bg-black/40 rounded-lg px-4 py-2 my-3 inline-block'>
                                    {error}
                                </div>
                            )}

                            <StyledButton
                                className='text-lg bg-[#00b69a] mt-4'
                                disabled={joining || !sessionId}
                                onClick={() => handleJoin(userInfo)}
                            >
                                {joining ? 'JOINING...' : 'JOIN GAME'}
                            </StyledButton>

                            <div className='text-white/50 text-xs mt-6'>
                                Your opponent creates the game and shares the Session ID with you.
                                <br />
                                Both players must have agreed on the buy-in and blind amounts.
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </WithSignined>
    )
}
