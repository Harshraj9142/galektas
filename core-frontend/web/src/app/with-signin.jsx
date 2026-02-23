'use client'
import StyledButton from '@/components/styled-button'
import { useRef, useEffect, useState } from 'react'
import useLocalStorageState from 'use-local-storage-state'
import WalletInfo from '@/components/wallet-info'
import { connectStellarWallet, getWalletState } from '@/fetcher/stellar'

export default function WithSignined({
  children
}) {
  const [userInfo, setUserInfo] = useLocalStorageState('userinfo', { defaultValue: { id: -1 } })
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState(null)

  // Auto-reconnect if we have stored wallet info
  useEffect(() => {
    const stored = getWalletState()
    if (stored.connected && stored.publicKey && (!userInfo?.address || userInfo.id === -1)) {
      setUserInfo({
        id: stored.publicKey.substring(0, 8),
        address: stored.publicKey,
        token: stored.publicKey, // Use address as token for local state
      })
    }
  }, [])

  const handleConnect = async () => {
    setConnecting(true)
    setError(null)
    try {
      const wallet = await connectStellarWallet()
      setUserInfo({
        id: wallet.publicKey.substring(0, 8),
        address: wallet.publicKey,
        token: wallet.publicKey,
      })
    } catch (err) {
      setError(err.message || 'Failed to connect wallet')
    } finally {
      setConnecting(false)
    }
  }

  const dealerRef = useRef(null)

  useEffect(() => {
    const handler = event => {
      if (dealerRef.current) {
        const { pageX, pageY } = event
        const { innerWidth, innerHeight } = window
        dealerRef.current.style.transform = `translate3d(${Math.min(Math.max(-20, (pageX - innerWidth / 2) / 30), 20)
          }px, ${Math.min(Math.max(-5, (pageY - innerHeight / 2) / 50), 5)
          }px, 0px)`
      }
    }
    document.documentElement.addEventListener('mousemove', handler)
    return () => {
      document.documentElement.removeEventListener('mousemove', handler)
    }
  }, [dealerRef.current])

  if (userInfo?.token && userInfo.address) {
    return (
      <div className='relative mt-36 w-[1280px] mx-auto'>
        {children(userInfo)}
        <WalletInfo />
      </div>
    )
  }

  return (
    <div className='bg-white w-[1280px] h-[720px] overflow-hidden mx-auto my-8 px-4 py-2 rounded-lg bg-cover bg-[url("/bg-2.jpg")] relative shadow-[0_0_20px_rgba(0,0,0,0.8)]'>
      <div className='absolute inset-0 bg-no-repeat bg-[url("/table-1.png")]'></div>
      <div className='absolute left-8 -right-8 top-14 -bottom-14 bg-no-repeat bg-[url("/dealer.png")] transform-gpu' ref={dealerRef}>
        <div className='absolute -left-8 right-8 -top-14 bottom-14 bg-no-repeat bg-[url("/card-0.png")] animate-floating'></div>
      </div>
      <div className='absolute top-0 left-1/2 right-0 bottom-0 pr-20 py-12'>
        <div className='relative text-center flex flex-col items-center justify-center h-full gap-6'>
          <div className='text-white font-black text-5xl [text-shadow:0_2px_8px_rgba(0,0,0,0.6)]'>
            ZK POKER
          </div>
          <div className='text-white/80 text-lg font-semibold'>
            Trustless Texas Hold'em on Stellar
          </div>
          <img src='/login-button-bg.png' className='max-w-[300px]' />
          <StyledButton
            roundedStyle='rounded-full'
            className='bg-[#ff9000] text-2xl'
            onClick={handleConnect}
            disabled={connecting}
          >
            {connecting ? 'Connecting...' : 'Connect Wallet'}
          </StyledButton>
          {error && (
            <div className='text-red-400 text-sm font-semibold bg-black/40 rounded-lg px-4 py-2'>
              {error}
            </div>
          )}
          <div className='text-white/50 text-xs mt-4'>
            Requires Freighter Wallet Extension
          </div>
        </div>
      </div>
    </div>
  )
}