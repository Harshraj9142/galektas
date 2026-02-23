/**
 * Game Logic Module for ZK Texas Hold'em
 *
 * Client-side game state management, hand evaluation,
 * card encoding, and ZK-related helpers.
 */

import { buildPoseidon } from 'circomlibjs';

let poseidon = null;

async function getPoseidon() {
    if (!poseidon) {
        poseidon = await buildPoseidon();
    }
    return poseidon;
}

// ─────────────────────────────────────────────
// Card Encoding
// ─────────────────────────────────────────────

export const SUITS = {
    DIAMONDS: 1,
    CLUBS: 2,
    HEARTS: 3,
    SPADES: 4,
};

export const VALUES = {
    2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10,
    J: 11, Q: 12, K: 13, A: 14,
};

export const SUIT_NAMES = ['', 'Diamonds', 'Clubs', 'Hearts', 'Spades'];
export const VALUE_NAMES = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

export const HAND_RANKS = {
    HIGH_CARD: 0,
    ONE_PAIR: 1,
    TWO_PAIR: 2,
    THREE_OF_A_KIND: 3,
    STRAIGHT: 4,
    FLUSH: 5,
    FULL_HOUSE: 6,
    FOUR_OF_A_KIND: 7,
    STRAIGHT_FLUSH: 8,
    ROYAL_FLUSH: 9,
};

export const HAND_RANK_NAMES = [
    'High Card', 'One Pair', 'Two Pair', 'Three of a Kind',
    'Straight', 'Flush', 'Full House', 'Four of a Kind',
    'Straight Flush', 'Royal Flush',
];

/**
 * Generate a full 52-card deck
 */
export function generateDeck() {
    const deck = [];
    for (let suit = 1; suit <= 4; suit++) {
        for (let value = 2; value <= 14; value++) {
            deck.push({ value, suit });
        }
    }
    return deck;
}

/**
 * Generate a random salt for card commitment
 */
export function generateSalt() {
    const bytes = new Uint8Array(31); // < BN254 field size
    crypto.getRandomValues(bytes);
    return BigInt('0x' + Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(''));
}

/**
 * Compute Poseidon commitment for a card
 */
export async function commitCard(value, suit, salt) {
    const pos = await getPoseidon();
    const F = pos.F;
    const hash = pos([value, suit, salt]);
    return F.toObject(hash).toString();
}

/**
 * Build a Merkle tree from card commitments using Poseidon
 */
export async function buildMerkleTree(commitments) {
    const pos = await getPoseidon();
    const F = pos.F;

    // Pad to next power of 2
    const targetSize = 64; // next power of 2 > 52
    const leaves = [...commitments];
    while (leaves.length < targetSize) {
        leaves.push(BigInt(0)); // Zero padding
    }

    let currentLevel = leaves.map(c => (typeof c === 'string' ? BigInt(c) : c));

    const tree = [currentLevel];

    while (currentLevel.length > 1) {
        const nextLevel = [];
        for (let i = 0; i < currentLevel.length; i += 2) {
            const hash = pos([currentLevel[i], currentLevel[i + 1]]);
            nextLevel.push(F.toObject(hash));
        }
        tree.push(nextLevel);
        currentLevel = nextLevel;
    }

    return {
        root: currentLevel[0].toString(),
        tree,
    };
}

/**
 * Get Merkle proof (path) for a leaf at given index
 */
export function getMerkleProof(tree, index) {
    const pathElements = [];
    const pathIndices = [];

    let currentIndex = index;

    for (let level = 0; level < tree.length - 1; level++) {
        const isRight = currentIndex % 2 === 1;
        const siblingIndex = isRight ? currentIndex - 1 : currentIndex + 1;

        pathElements.push(tree[level][siblingIndex].toString());
        pathIndices.push(isRight ? 1 : 0);

        currentIndex = Math.floor(currentIndex / 2);
    }

    return { pathElements, pathIndices };
}

// ─────────────────────────────────────────────
// Hand Evaluation
// ─────────────────────────────────────────────

/**
 * Evaluate the best 5-card hand from 7 cards
 * Returns { rank, highCard, description }
 */
export function evaluateHand(cards) {
    // cards = [{value, suit}, ...] — 7 cards total
    const values = cards.map(c => c.value).sort((a, b) => b - a);
    const suits = cards.map(c => c.suit);

    // Count value frequencies
    const valueCounts = {};
    for (const v of values) {
        valueCounts[v] = (valueCounts[v] || 0) + 1;
    }

    // Check for flush
    const suitCounts = {};
    for (const s of suits) {
        suitCounts[s] = (suitCounts[s] || 0) + 1;
    }
    const flushSuit = Object.entries(suitCounts).find(([_, count]) => count >= 5);
    const isFlush = !!flushSuit;

    // Check for straight
    const uniqueValues = [...new Set(values)].sort((a, b) => b - a);
    let isStraight = false;
    let straightHigh = 0;

    for (let i = 0; i <= uniqueValues.length - 5; i++) {
        if (uniqueValues[i] - uniqueValues[i + 4] === 4) {
            isStraight = true;
            straightHigh = uniqueValues[i];
            break;
        }
    }

    // Check wheel (A-2-3-4-5)
    if (!isStraight && uniqueValues.includes(14) && uniqueValues.includes(5) &&
        uniqueValues.includes(4) && uniqueValues.includes(3) && uniqueValues.includes(2)) {
        isStraight = true;
        straightHigh = 5;
    }

    // Determine hand rank
    const counts = Object.values(valueCounts).sort((a, b) => b - a);
    const highCard = values[0];

    if (isStraight && isFlush) {
        if (straightHigh === 14) {
            return { rank: HAND_RANKS.ROYAL_FLUSH, highCard: 14, description: 'Royal Flush' };
        }
        return { rank: HAND_RANKS.STRAIGHT_FLUSH, highCard: straightHigh, description: `Straight Flush (${VALUE_NAMES[straightHigh]} high)` };
    }

    if (counts[0] === 4) {
        const quadValue = parseInt(Object.entries(valueCounts).find(([_, c]) => c === 4)[0]);
        return { rank: HAND_RANKS.FOUR_OF_A_KIND, highCard: quadValue, description: `Four of a Kind (${VALUE_NAMES[quadValue]}s)` };
    }

    if (counts[0] === 3 && counts[1] >= 2) {
        const tripValue = parseInt(Object.entries(valueCounts).find(([_, c]) => c === 3)[0]);
        return { rank: HAND_RANKS.FULL_HOUSE, highCard: tripValue, description: `Full House (${VALUE_NAMES[tripValue]}s full)` };
    }

    if (isFlush) {
        return { rank: HAND_RANKS.FLUSH, highCard, description: `Flush (${VALUE_NAMES[highCard]} high)` };
    }

    if (isStraight) {
        return { rank: HAND_RANKS.STRAIGHT, highCard: straightHigh, description: `Straight (${VALUE_NAMES[straightHigh]} high)` };
    }

    if (counts[0] === 3) {
        const tripValue = parseInt(Object.entries(valueCounts).find(([_, c]) => c === 3)[0]);
        return { rank: HAND_RANKS.THREE_OF_A_KIND, highCard: tripValue, description: `Three of a Kind (${VALUE_NAMES[tripValue]}s)` };
    }

    if (counts[0] === 2 && counts[1] === 2) {
        const pairs = Object.entries(valueCounts).filter(([_, c]) => c === 2).map(([v]) => parseInt(v)).sort((a, b) => b - a);
        return { rank: HAND_RANKS.TWO_PAIR, highCard: pairs[0], description: `Two Pair (${VALUE_NAMES[pairs[0]]}s and ${VALUE_NAMES[pairs[1]]}s)` };
    }

    if (counts[0] === 2) {
        const pairValue = parseInt(Object.entries(valueCounts).find(([_, c]) => c === 2)[0]);
        return { rank: HAND_RANKS.ONE_PAIR, highCard: pairValue, description: `One Pair (${VALUE_NAMES[pairValue]}s)` };
    }

    return { rank: HAND_RANKS.HIGH_CARD, highCard, description: `High Card (${VALUE_NAMES[highCard]})` };
}

/**
 * Compare two evaluated hands
 * Returns: 1 if hand1 wins, -1 if hand2 wins, 0 if tie
 */
export function compareHands(hand1, hand2) {
    if (hand1.rank !== hand2.rank) {
        return hand1.rank > hand2.rank ? 1 : -1;
    }
    if (hand1.highCard !== hand2.highCard) {
        return hand1.highCard > hand2.highCard ? 1 : -1;
    }
    return 0;
}

// ─────────────────────────────────────────────
// Shuffle Protocol Helpers
// ─────────────────────────────────────────────

/**
 * Generate a random permutation of [0..n-1]
 * (Fisher-Yates shuffle)
 */
export function generatePermutation(n) {
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    return perm;
}

/**
 * Apply a permutation + re-encryption to a deck of commitments
 */
export async function applyShuffleStep(deckCommitments, permutation) {
    const pos = await getPoseidon();
    const F = pos.F;

    const reSalts = Array.from({ length: 52 }, () => generateSalt());
    const outputDeck = [];

    for (let j = 0; j < 52; j++) {
        const originalCommitment = BigInt(deckCommitments[permutation[j]]);
        const hash = pos([originalCommitment, reSalts[j]]);
        outputDeck.push(F.toObject(hash).toString());
    }

    return {
        outputDeck,
        reSalts: reSalts.map(s => s.toString()),
    };
}

// ─────────────────────────────────────────────
// Game State Machine (Client-side)
// ─────────────────────────────────────────────

export const PHASES = {
    WAITING: 'Waiting',
    SHUFFLING: 'Shuffling',
    PREFLOP: 'PreFlop',
    FLOP: 'Flop',
    TURN: 'Turn',
    RIVER: 'River',
    SHOWDOWN: 'Showdown',
    COMPLETE: 'Complete',
};

export class PokerGameClient {
    constructor() {
        this.sessionId = null;
        this.myPlayerNum = null;
        this.myHoleCards = null;
        this.myCardSalts = null;
        this.communityCards = [];
        this.phase = PHASES.WAITING;
    }

    /**
     * Set up player's hole cards with commitments
     */
    async setupHoleCards(card1, card2) {
        const salt1 = generateSalt();
        const salt2 = generateSalt();

        const commitment1 = await commitCard(card1.value, card1.suit, salt1);
        const commitment2 = await commitCard(card2.value, card2.suit, salt2);

        this.myHoleCards = [card1, card2];
        this.myCardSalts = [salt1, salt2];

        return { commitment1, commitment2, salt1, salt2 };
    }

    /**
     * Get all 7 cards for hand evaluation
     */
    getFullHand() {
        if (!this.myHoleCards || this.communityCards.length < 5) return null;
        return [...this.myHoleCards, ...this.communityCards];
    }

    /**
     * Evaluate current hand
     */
    evaluateMyHand() {
        const fullHand = this.getFullHand();
        if (!fullHand) return null;
        return evaluateHand(fullHand);
    }
}
