import React from 'react'

/**
 * MessageBox — in-game notification / toast for system messages
 * Used by action feedback, error notices, and opponent events.
 */
export default function MessageBox({ messages = [] }) {
    if (!messages.length) return null

    return (
        <div className='absolute bottom-28 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 pointer-events-none'>
            {messages.map((msg, i) => (
                <div
                    key={i}
                    className='bg-black/70 text-white text-sm font-semibold px-5 py-2 rounded-full
                     border border-white/10 shadow-lg backdrop-blur-sm
                     animate-[fadeInUp_0.3s_ease-out]'
                >
                    {msg}
                </div>
            ))}
        </div>
    )
}
