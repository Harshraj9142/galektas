import classNames from 'classnames'
import PlayingCard from '@/components/cards'

/**
 * HoleCards — displays the current player's two private hole cards.
 *
 * Props:
 *  cards       — array of card objects from game-logic: [{value, suit}, {value, suit}]
 *               OR encoded integers (value*10 + suit + 1) if coming from contract
 *  revealed    — if false, cards are shown face-down (during commit phase)
 *  className   — extra layout classes
 */
export default function HoleCards({ cards = [], revealed = true, className = '' }) {
    const [card1, card2] = cards

    return (
        <div className={classNames(
            'flex gap-2 items-end justify-center',
            className
        )}>
            {/* Label */}
            <div className='absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap'>
                <div className='text-xs font-black text-[#fdda24]/80 px-2 py-0.5 rounded-full bg-black/30'>
                    YOUR CARDS
                </div>
            </div>

            {[card1, card2].map((card, i) => {
                const encoded = card
                    ? (typeof card === 'object' ? card.value * 10 + card.suit + 1 : card)
                    : undefined

                return (
                    <div
                        key={i}
                        className={classNames(
                            'transition-all duration-500',
                            revealed && encoded ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-70'
                        )}
                    >
                        <div className='scale-75 origin-bottom'>
                            <PlayingCard
                                value={revealed && encoded ? encoded : undefined}
                                back='back0'
                            />
                        </div>
                    </div>
                )
            })}

            {/* "Waiting for cards" placeholder if no cards yet */}
            {cards.length === 0 && (
                <>
                    {[0, 1].map(i => (
                        <div key={i} className='scale-75 origin-bottom opacity-30'>
                            <PlayingCard back='back0' />
                        </div>
                    ))}
                </>
            )}
        </div>
    )
}
