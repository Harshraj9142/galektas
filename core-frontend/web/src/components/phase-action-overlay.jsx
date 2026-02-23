'use client'
import { useState, useEffect, useCallback } from 'react'
import useSWR from 'swr'
import { mutate } from 'swr'
import useLocalStorageState from 'use-local-storage-state'
import classNames from 'classnames'
import stateFetcher from '@/fetcher/state'
import StyledButton from '@/components/styled-button'
import {
    submitShuffleP1,
    submitShuffleP2,
    commitHoleCards,
    submitShowdown,
} from '@/lib/stellar'
import {
    generateDeck,
    generatePermutation,
    applyShuffleStep,
    buildMerkleTree,
    getMerkleProof,
    generateSalt,
    commitCard,
    evaluateHand,
    HAND_RANK_NAMES,
} from '@/lib/game-logic'
import {
    proveShuffleStep,
    proveCardCommitment,
    proveCardReveal,
} from '@/lib/zk'

/**
 * PhaseActionOverlay
 *
 * Watches the current game phase and automatically presents the correct UI
 * for actions that require ZK proof generation:
 *   - Shuffle1 / Shuffle2 : Generate shuffle proof + submit
 *   - Committing          : Generate card commitment proof + submit
 *   - Showdown            : Generate card reveal proof + submit
 *
 * Sits on top of the game table as a translucent overlay.
 */
export default function PhaseActionOverlay({ gameId, myHoleCards, setMyHoleCards }) {
    const [userInfo] = useLocalStorageState('userinfo')
    const { data: gameRoom } = useSWR('local:gameRoom', stateFetcher)

    const [status, setStatus] = useState(null)   // null | 'working' | 'done' | 'error'
    const [message, setMessage] = useState('')
    const [errorMsg, setErrorMsg] = useState('')
    const [actionDone, setActionDone] = useState(false)

    // Reset actionDone when phase changes so we re-trigger for next phase
    const phase = gameRoom?.phase
    useEffect(() => { setActionDone(false) }, [phase])

    const wallet = userInfo?.address ? { publicKey: userInfo.address } : null
    const sessionId = gameId ? parseInt(gameId) : null

    // ─────────────────────────────────────────
    // Shuffle Phase Helper
    // ─────────────────────────────────────────
    const handleShuffle = useCallback(async (isP1) => {
        if (!wallet || !sessionId || actionDone) return
        setActionDone(true)
        setStatus('working')
        setMessage(isP1 ? 'Generating your shuffle proof (P1)…' : 'Generating your shuffle proof (P2)…')

        try {
            // Build the canonical deck and commit each card
            const deck = generateDeck()
            const salts = deck.map(() => generateSalt())
            const cardCommitments = await Promise.all(
                deck.map((card, i) => commitCard(card.value, card.suit, salts[i]))
            )

            // Pick a random permutation and re-encrypt
            const permutation = generatePermutation(52)
            const { outputDeck, reSalts } = await applyShuffleStep(cardCommitments, permutation)

            // Build Merkle tree of output deck
            const { root, tree } = await buildMerkleTree(outputDeck)

            setMessage('Generating ZK proof…')

            const { shuffledDeck, proofBytes } = await proveShuffleStep({
                inputDeck: cardCommitments,
                outputDeck,
                permutation,
                reSalts,
            })

            setMessage('Submitting shuffle to chain…')

            if (isP1) {
                await submitShuffleP1(wallet, sessionId, shuffledDeck, proofBytes)
            } else {
                const deckRoot = Array.from(Buffer.from(root.replace('0x', ''), 'hex'))
                await submitShuffleP2(wallet, sessionId, shuffledDeck, deckRoot, proofBytes)
            }

            setStatus('done')
            setMessage('Shuffle submitted! Waiting for opponent…')
            mutate('local:gameRoom')
        } catch (err) {
            console.error('Shuffle failed:', err)
            setStatus('error')
            setErrorMsg(err.message || 'Shuffle failed')
            setActionDone(false) // Allow retry
        }
    }, [wallet, sessionId, actionDone])

    // ─────────────────────────────────────────
    // Card Commitment Phase Helper
    // ─────────────────────────────────────────
    const handleCommit = useCallback(async (card1, card2) => {
        if (!wallet || !sessionId || actionDone) return
        setActionDone(true)
        setStatus('working')
        setMessage('Generating card commitment proof…')

        try {
            const salt1 = generateSalt()
            const salt2 = generateSalt()

            // Build deck commitments for Merkle inclusion proof
            const deck = generateDeck()
            const deckSalts = deck.map(() => generateSalt())
            const cardCommitments = await Promise.all(
                deck.map((c, i) => commitCard(c.value, c.suit, deckSalts[i]))
            )
            const { tree } = await buildMerkleTree(cardCommitments)

            // Find card indices in deck
            const idx1 = deck.findIndex(c => c.value === card1.value && c.suit === card1.suit)
            const idx2 = deck.findIndex(c => c.value === card2.value && c.suit === card2.suit)

            const proof1 = getMerkleProof(tree, idx1)
            const proof2 = getMerkleProof(tree, idx2)
            const { root } = await buildMerkleTree(cardCommitments)

            const { commitment1, commitment2, nullifier, proofBytes } = await proveCardCommitment({
                card1Value: card1.value, card1Suit: card1.suit, card1Salt: salt1.toString(),
                card2Value: card2.value, card2Suit: card2.suit, card2Salt: salt2.toString(),
                card1PathElements: proof1.pathElements,
                card1PathIndices: proof1.pathIndices,
                card2PathElements: proof2.pathElements,
                card2PathIndices: proof2.pathIndices,
                deckRoot: root,
                gameId: sessionId,
                roundId: 1,
            })

            setMessage('Submitting card commitments…')

            // Save my actual hole cards locally for showdown
            setMyHoleCards({ card1, card2, salt1, salt2, commitment1, commitment2 })

            const c1Bytes = [...Buffer.from(commitment1.replace('0x', '').padStart(64, '0'), 'hex')]
            const c2Bytes = [...Buffer.from(commitment2.replace('0x', '').padStart(64, '0'), 'hex')]
            const nullBytes = [...Buffer.from(nullifier.replace('0x', '').padStart(64, '0'), 'hex')]

            await commitHoleCards(wallet, sessionId, c1Bytes, c2Bytes, nullBytes, proofBytes)

            setStatus('done')
            setMessage('Cards committed! Waiting for opponent…')
            mutate('local:gameRoom')
        } catch (err) {
            console.error('Commit failed:', err)
            setStatus('error')
            setErrorMsg(err.message || 'Card commitment failed')
            setActionDone(false)
        }
    }, [wallet, sessionId, actionDone, setMyHoleCards])

    // ─────────────────────────────────────────
    // Showdown Phase Helper
    // ─────────────────────────────────────────
    const handleShowdown = useCallback(async () => {
        if (!wallet || !sessionId || !myHoleCards || actionDone) return
        setActionDone(true)
        setStatus('working')
        setMessage('Evaluating hand and generating reveal proof…')

        try {
            const { card1, card2, salt1, salt2, commitment1, commitment2 } = myHoleCards

            // Get community cards from SWR store
            const communityCards = (await stateFetcher('local:communityCards')) || []
            const allCards = [card1, card2, ...communityCards.slice(0, 5).map(encoded => ({
                value: Math.floor((encoded - 1) / 10),
                suit: ((encoded - 1) % 10) + 1,
            }))]

            const { rank, highCard } = evaluateHand(allCards)

            const { nullifier, proofBytes } = await proveCardReveal({
                commitment1,
                commitment2,
                revealedValue1: card1.value, revealedSuit1: card1.suit,
                revealedValue2: card2.value, revealedSuit2: card2.suit,
                salt1: salt1.toString(), salt2: salt2.toString(),
                gameId: sessionId,
                roundId: 1,
            })

            setMessage(`Submitting showdown: ${HAND_RANK_NAMES[rank]}…`)

            const nullBytes = [...Buffer.from(nullifier.replace('0x', '').padStart(64, '0'), 'hex')]
            await submitShowdown(wallet, sessionId, rank, highCard, nullBytes, proofBytes)

            setStatus('done')
            setMessage('Showdown submitted! Waiting for result…')
            mutate('local:gameRoom')
        } catch (err) {
            console.error('Showdown failed:', err)
            setStatus('error')
            setErrorMsg(err.message || 'Showdown failed')
            setActionDone(false)
        }
    }, [wallet, sessionId, myHoleCards, actionDone])

    // ─────────────────────────────────────────
    // Determine if this player needs to act
    // ─────────────────────────────────────────
    if (!gameRoom || !userInfo?.address) return null

    const myAddress = userInfo.address
    const phaseNum = gameRoom.phaseNum ?? 0

    // Shuffle P1: only player whose currentTurn === 1 AND phase is Shuffle1
    const isShuffleP1 = phaseNum === 1 && gameRoom.currentTurn === 1
    // Shuffle P2: only player whose currentTurn === 2 AND phase is Shuffle2
    const isShuffleP2 = phaseNum === 2 && gameRoom.currentTurn === 2
    // Committing: both players need to commit — show UI when in Committing phase
    const isCommitting = phaseNum === 3
    // Showdown: both players must reveal
    const isShowdown = phaseNum === 8

    const needsAction = isShuffleP1 || isShuffleP2 || isCommitting || isShowdown

    if (!needsAction && !status) return null

    return (
        <div className={classNames(
            'absolute inset-0 z-40 flex items-center justify-center',
            'bg-black/60 backdrop-blur-sm',
            !needsAction && status === 'done' ? 'pointer-events-none' : 'pointer-events-auto'
        )}>
            <div className='bg-[rgb(20,20,35)] border border-white/10 rounded-2xl p-8 max-w-md w-full mx-8 shadow-2xl'>

                {/* Phase header */}
                <div className='text-center mb-6'>
                    <div className='text-[#fdda24] font-black text-xl mb-1'>
                        {isShuffleP1 && '🔀 Shuffle Phase (Your Turn)'}
                        {isShuffleP2 && '🔀 Shuffle Phase (Your Turn)'}
                        {isCommitting && '🤫 Commit Your Cards'}
                        {isShowdown && '🃏 Showdown — Reveal Your Hand'}
                        {!needsAction && status === 'done' && '✅ Action Submitted'}
                    </div>
                    <div className='text-white/60 text-sm'>
                        {isShuffleP1 && 'You are Player 1. Shuffle the deck with a ZK proof.'}
                        {isShuffleP2 && 'You are Player 2. Apply your shuffle on top of P1\'s deck.'}
                        {isCommitting && 'Commit your 2 hole cards with a ZK proof. Pick any two cards from the deck.'}
                        {isShowdown && 'Reveal your cards and prove your hand rank.'}
                    </div>
                </div>

                {/* Status message */}
                {status === 'working' && (
                    <div className='flex items-center gap-3 mb-6 bg-white/5 rounded-xl px-4 py-3'>
                        <div className='w-5 h-5 border-2 border-[#fdda24] border-t-transparent rounded-full animate-spin flex-shrink-0' />
                        <div className='text-white text-sm'>{message}</div>
                    </div>
                )}
                {status === 'done' && (
                    <div className='mb-6 bg-green-900/30 border border-green-500/30 rounded-xl px-4 py-3 text-green-400 text-sm text-center'>
                        ✓ {message}
                    </div>
                )}
                {status === 'error' && (
                    <div className='mb-6 bg-red-900/30 border border-red-500/30 rounded-xl px-4 py-3 text-red-400 text-sm'>
                        ⚠ {errorMsg}
                    </div>
                )}

                {/* Action buttons */}
                {(isShuffleP1 || isShuffleP2) && status !== 'working' && status !== 'done' && (
                    <StyledButton
                        className='w-full bg-[#fdda24] text-black font-black text-base'
                        onClick={() => handleShuffle(isShuffleP1)}
                    >
                        <div className='py-2 px-6'>SHUFFLE DECK</div>
                    </StyledButton>
                )}

                {isCommitting && status !== 'working' && status !== 'done' && (
                    <CardPickerUI onConfirm={(c1, c2) => handleCommit(c1, c2)} />
                )}

                {isShowdown && status !== 'working' && status !== 'done' && (
                    <StyledButton
                        className='w-full bg-purple-600 font-black text-base'
                        disabled={!myHoleCards}
                        onClick={handleShowdown}
                    >
                        <div className='py-2 px-6'>
                            {myHoleCards ? 'REVEAL & PROVE HAND' : 'Waiting for your committed cards…'}
                        </div>
                    </StyledButton>
                )}

                {/* Proof timing note */}
                {status === 'working' && (
                    <div className='mt-4 text-white/40 text-xs text-center'>
                        ZK proof generation takes 3–15 seconds in your browser
                    </div>
                )}
            </div>
        </div>
    )
}

// ─────────────────────────────────────────
// Simple card picker for the Committing phase
// ─────────────────────────────────────────
const SUITS_LABELS = ['', '♦', '♣', '♥', '♠']
const VALUE_LABELS = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const SUIT_COLORS = ['', 'text-red-400', 'text-white', 'text-red-400', 'text-white']

function CardPickerUI({ onConfirm }) {
    const [card1, setCard1] = useState(null)
    const [card2, setCard2] = useState(null)
    const [step, setStep] = useState(1) // 1 = pick card1, 2 = pick card2

    const pickCard = (card) => {
        if (step === 1) { setCard1(card); setStep(2) }
        else { setCard2(card); setStep(3) }
    }

    return (
        <div>
            <div className='text-white/70 text-xs text-center mb-4'>
                {step === 1 && 'Select your FIRST hole card:'}
                {step === 2 && 'Select your SECOND hole card:'}
                {step === 3 && (
                    <span className='text-[#fdda24]'>
                        {VALUE_LABELS[card1.value]}{SUITS_LABELS[card1.suit]} &amp;&amp; {VALUE_LABELS[card2.value]}{SUITS_LABELS[card2.suit]} — confirm to commit
                    </span>
                )}
            </div>

            {step < 3 && (
                <div className='grid grid-cols-13 gap-0.5 mb-4 overflow-y-auto max-h-40'>
                    {/* 4 suits × 13 values = 52 cards */}
                    {[1, 2, 3, 4].map(suit =>
                        Array.from({ length: 13 }, (_, i) => i + 2).map(value => {
                            const isCard1 = card1?.value === value && card1?.suit === suit
                            return (
                                <button
                                    key={`${suit}-${value}`}
                                    onClick={() => pickCard({ value, suit })}
                                    disabled={isCard1}
                                    className={classNames(
                                        'text-xs rounded px-1 py-0.5 font-black transition-colors',
                                        SUIT_COLORS[suit],
                                        isCard1
                                            ? 'bg-[#fdda24]/20 opacity-40 cursor-not-allowed'
                                            : 'bg-white/5 hover:bg-white/20 cursor-pointer'
                                    )}
                                >
                                    {VALUE_LABELS[value]}{SUITS_LABELS[suit]}
                                </button>
                            )
                        })
                    )}
                </div>
            )}

            {step === 3 && (
                <div className='flex gap-3'>
                    <StyledButton
                        className='flex-1 bg-white/10'
                        onClick={() => { setCard1(null); setCard2(null); setStep(1) }}
                    >
                        <div className='py-1.5 px-3 text-sm'>RESET</div>
                    </StyledButton>
                    <StyledButton
                        className='flex-1 bg-[#fdda24] text-black font-black'
                        onClick={() => onConfirm(card1, card2)}
                    >
                        <div className='py-1.5 px-3 text-sm'>COMMIT CARDS</div>
                    </StyledButton>
                </div>
            )}
        </div>
    )
}
