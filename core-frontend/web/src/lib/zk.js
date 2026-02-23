/**
 * ZK Proof Generation Module
 *
 * Client-side Groth16 proof generation using snarkjs WASM.
 * Proofs are generated in the browser and submitted to the
 * Soroban contract for on-chain verification.
 */

import * as snarkjs from 'snarkjs';

// Circuit WASM and zkey files (loaded from /public/circuits/)
const CIRCUIT_PATHS = {
    cardCommitment: {
        wasm: '/circuits/card_commitment/card_commitment_js/card_commitment.wasm',
        zkey: '/circuits/card_commitment/card_commitment.zkey',
        vkey: '/circuits/card_commitment/vkey.json',
    },
    cardReveal: {
        wasm: '/circuits/card_reveal/card_reveal_js/card_reveal.wasm',
        zkey: '/circuits/card_reveal/card_reveal.zkey',
        vkey: '/circuits/card_reveal/vkey.json',
    },
    shuffle: {
        wasm: '/circuits/zk_shuffle/zk_shuffle_js/zk_shuffle.wasm',
        zkey: '/circuits/zk_shuffle/zk_shuffle.zkey',
        vkey: '/circuits/zk_shuffle/vkey.json',
    },
    handCompare: {
        wasm: '/circuits/hand_compare/hand_compare_js/hand_compare.wasm',
        zkey: '/circuits/hand_compare/hand_compare.zkey',
        vkey: '/circuits/hand_compare/vkey.json',
    },
    rangeProof: {
        wasm: '/circuits/range_proof/range_proof_js/range_proof.wasm',
        zkey: '/circuits/range_proof/range_proof.zkey',
        vkey: '/circuits/range_proof/vkey.json',
    },
};

// ─────────────────────────────────────────────
// Generic proof generation
// ─────────────────────────────────────────────

async function generateProof(circuitName, inputs) {
    const paths = CIRCUIT_PATHS[circuitName];
    if (!paths) throw new Error(`Unknown circuit: ${circuitName}`);

    console.log(`[ZK] Generating ${circuitName} proof...`);
    const startTime = Date.now();

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
        inputs,
        paths.wasm,
        paths.zkey
    );

    const elapsed = Date.now() - startTime;
    console.log(`[ZK] ${circuitName} proof generated in ${elapsed}ms`);

    return { proof, publicSignals };
}

async function verifyProofLocally(circuitName, proof, publicSignals) {
    const paths = CIRCUIT_PATHS[circuitName];
    const vkeyResponse = await fetch(paths.vkey);
    const vkey = await vkeyResponse.json();

    return await snarkjs.groth16.verify(vkey, publicSignals, proof);
}

/**
 * Serialize a Groth16 proof to 256-byte BN254 uncompressed format.
 *
 * Layout (matches what the on-chain verifier expects):
 *   pi_a : 64  bytes — G1 point: [x_be_32, y_be_32]
 *   pi_b : 128 bytes — G2 point: [x0_be_32, x1_be_32, y0_be_32, y1_be_32]
 *            snarkjs stores pi_b[i] as [u, v] where the field element is u + v*i
 *            On-chain convention: serialize as [real, imag] pairs.
 *   pi_c : 64  bytes — G1 point: [x_be_32, y_be_32]
 *   Total: 256 bytes
 */
function fieldToBe32(decimalStr) {
    // Convert a decimal string to a 32-byte big-endian Uint8Array
    let n = BigInt(decimalStr)
    const buf = new Uint8Array(32)
    for (let i = 31; i >= 0; i--) {
        buf[i] = Number(n & 0xffn)
        n >>= 8n
    }
    return buf
}

function serializeG1(point) {
    // point = [x_decimal, y_decimal, "1"]  (projective; z=1 means affine)
    const out = new Uint8Array(64)
    out.set(fieldToBe32(point[0]), 0)
    out.set(fieldToBe32(point[1]), 32)
    return out
}

function serializeG2(point) {
    // point = [[x0, x1], [y0, y1], ["1","0"]]
    // Fp2 element = x0 + x1·i  (snarkjs stores as [real, imag] in each sub-array)
    const out = new Uint8Array(128)
    out.set(fieldToBe32(point[0][0]), 0)   // x real
    out.set(fieldToBe32(point[0][1]), 32)  // x imag
    out.set(fieldToBe32(point[1][0]), 64)  // y real
    out.set(fieldToBe32(point[1][1]), 96)  // y imag
    return out
}

export function serializeProof(proof) {
    const pi_a = serializeG1(proof.pi_a)   // 64 bytes
    const pi_b = serializeG2(proof.pi_b)   // 128 bytes
    const pi_c = serializeG1(proof.pi_c)   // 64 bytes

    const out = new Uint8Array(256)
    out.set(pi_a, 0)
    out.set(pi_b, 64)
    out.set(pi_c, 192)
    return out
}

/**
 * Serialize proof + public signals into a single Bytes payload for on-chain submission.
 *
 * Layout: [256-byte proof] || [n × 32-byte public signals (big-endian)]
 *
 * The on-chain verifier's extract_pub_signals() reads the signals from offset 256.
 * Each decimal string in publicSignals is encoded as a 32-byte big-endian field element.
 */
export function serializeProofWithSignals(proof, publicSignals) {
    const proofBytes = serializeProof(proof)   // 256 bytes
    const n = publicSignals.length
    const total = new Uint8Array(256 + n * 32)
    total.set(proofBytes, 0)
    for (let i = 0; i < n; i++) {
        total.set(fieldToBe32(BigInt(publicSignals[i])), 256 + i * 32)
    }
    return total
}

// ─────────────────────────────────────────────
// Card Commitment Proof
// ─────────────────────────────────────────────

/**
 * Generate a proof that you own 2 specific hole cards
 * and they exist in the committed deck
 */
export async function proveCardCommitment({
    card1Value, card1Suit, card1Salt,
    card2Value, card2Suit, card2Salt,
    card1PathElements, card1PathIndices,
    card2PathElements, card2PathIndices,
    deckRoot,
    gameId,   // Nullifier: game session ID
    roundId,  // Nullifier: round within game
}) {
    const inputs = {
        card1Value, card1Suit, card1Salt,
        card2Value, card2Suit, card2Salt,
        card1PathElements, card1PathIndices,
        card2PathElements, card2PathIndices,
        deckRoot,
        gameId,
        roundId,
    };

    const { proof, publicSignals } = await generateProof('cardCommitment', inputs);

    const valid = await verifyProofLocally('cardCommitment', proof, publicSignals);
    if (!valid) throw new Error('Card commitment proof invalid locally!');

    return {
        commitment1: publicSignals[0],
        commitment2: publicSignals[1],
        nullifier: publicSignals[2],
        // proof || 6×32 public signals — on-chain verifier reads deckRoot (sigs[3])
        proofBytes: serializeProofWithSignals(proof, publicSignals),
    };
}

// ─────────────────────────────────────────────
// Card Reveal Proof (Showdown)
// ─────────────────────────────────────────────

/**
 * Prove that revealed hole cards match original commitments.
 * This prevents claiming different cards at showdown.
 */
export async function proveCardReveal({
    commitment1, commitment2,
    revealedValue1, revealedSuit1,
    revealedValue2, revealedSuit2,
    salt1, salt2,
    gameId,
    roundId,
}) {
    const inputs = {
        commitment1, commitment2,
        revealedValue1, revealedSuit1,
        revealedValue2, revealedSuit2,
        salt1, salt2,
        gameId,
        roundId,
    };

    const { proof, publicSignals } = await generateProof('cardReveal', inputs);

    const valid = await verifyProofLocally('cardReveal', proof, publicSignals);
    if (!valid) throw new Error('Card reveal proof invalid locally!');

    return {
        nullifier: publicSignals[0],
        // proof || 8×32 public signals — on-chain verifier cross-checks commitment1/2
        proofBytes: serializeProofWithSignals(proof, publicSignals),
    };
}

// ─────────────────────────────────────────────
// Shuffle Proof
// ─────────────────────────────────────────────

/**
 * Generate a proof that you applied a valid permutation to the deck
 */
export async function proveShuffleStep({
    inputDeck,
    outputDeck,
    permutation,
    reSalts,
}) {
    const inputs = {
        inputDeck,
        outputDeck,
        permutation,
        reSalts,
    };

    const { proof, publicSignals } = await generateProof('shuffle', inputs);

    const valid = await verifyProofLocally('shuffle', proof, publicSignals);
    if (!valid) throw new Error('Shuffle proof invalid locally!');

    // ShuffleProof public signals layout (104 total for DECK_SIZE=52):
    //   [0  .. 51] = inputDeck  (the original commitments — same as input)
    //   [52 .. 103] = outputDeck (the permuted + re-encrypted deck)
    const shuffledDeck = publicSignals.slice(52, 104)  // outputDeck

    return {
        shuffledDeck,
        proofBytes: serializeProof(proof),
    };
}

// ─────────────────────────────────────────────
// Hand Comparison Proof
// ─────────────────────────────────────────────

/**
 * Generate a proof of your hand's rank for showdown
 */
export async function proveHandRank({
    holeValue1, holeSuit1, holeSalt1,
    holeValue2, holeSuit2, holeSalt2,
    communityValues, communitySuits,
    claimedRank, highCard,
    commitment1, commitment2,
}) {
    const inputs = {
        holeValue1, holeSuit1, holeSalt1,
        holeValue2, holeSuit2, holeSalt2,
        communityValues, communitySuits,
        claimedRank, highCard,
        commitment1, commitment2,
    };

    const { proof, publicSignals } = await generateProof('handCompare', inputs);

    const valid = await verifyProofLocally('handCompare', proof, publicSignals);
    if (!valid) throw new Error('Hand comparison proof invalid locally!');

    return {
        // proof || public signals (claimedRank, highCard, commitments, community)
        proofBytes: serializeProofWithSignals(proof, publicSignals),
    };
}

// ─────────────────────────────────────────────
// Range Proof (Bet Solvency)
// ─────────────────────────────────────────────

/**
 * Prove you have enough chips to cover a bet
 */
export async function proveBetSolvency({
    balance, salt, betAmount, minBet, maxBet, balanceCommitment,
}) {
    const inputs = {
        balance, salt, betAmount, minBet, maxBet, balanceCommitment,
    };

    const { proof, publicSignals } = await generateProof('rangeProof', inputs);

    const valid = await verifyProofLocally('rangeProof', proof, publicSignals);
    if (!valid) throw new Error('Range proof invalid locally!');

    return {
        proofBytes: serializeProof(proof),
    };
}
