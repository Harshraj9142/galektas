/**
 * Debugger component — Stellar version
 * Shows game state from contract for debugging purposes
 */
import { useState } from 'react'
import useLocalStorageState from 'use-local-storage-state'
import { getGameState } from '@/lib/stellar'

export default function Debugger() {
  const [userInfo] = useLocalStorageState('userinfo')
  const [sessionId, setSessionId] = useState('')
  const [gameState, setGameState] = useState(null)
  const [error, setError] = useState(null)

  const fetchState = async () => {
    try {
      setError(null)
      const state = await getGameState(parseInt(sessionId))
      setGameState(state)
    } catch (err) {
      setError(err.message)
      setGameState(null)
    }
  }

  return (
    <div className='p-4 bg-black/80 text-white rounded-lg m-4 text-xs font-mono'>
      <h3 className='font-bold text-sm mb-2'>🔧 Debugger</h3>
      <div className='flex gap-2 mb-2'>
        <input
          value={sessionId}
          onChange={e => setSessionId(e.target.value)}
          placeholder='Session ID'
          className='bg-black/40 px-2 py-1 rounded text-white border border-white/20'
        />
        <button onClick={fetchState} className='bg-blue-600 px-3 py-1 rounded hover:bg-blue-500'>
          Fetch
        </button>
      </div>
      {error && <div className='text-red-400'>{error}</div>}
      {gameState && <pre className='whitespace-pre-wrap overflow-auto max-h-60'>{JSON.stringify(gameState, null, 2)}</pre>}
    </div>
  )
}