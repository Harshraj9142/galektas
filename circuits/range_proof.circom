pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";
include "../node_modules/circomlib/circuits/poseidon.circom";

// ─────────────────────────────────────────────────────────────
// RangeProof — Prove balance >= betAmount without revealing balance
// ─────────────────────────────────────────────────────────────
//
// Proves: "I have at least `betAmount` chips" without revealing
//         the actual balance.
//
// Uses bit decomposition to prove (balance - betAmount) >= 0,
// i.e., the difference is a non-negative N-bit number.
//
// Public:
//   - betAmount (the amount being wagered)
//   - balanceCommitment (Poseidon hash of balance + salt)
//
// Private:
//   - balance (actual chip count)
//   - salt (blinding factor for commitment)
// ─────────────────────────────────────────────────────────────

template RangeProof() {
    // Supports balances up to 2^64
    var MAX_BITS = 64;

    // Private inputs
    signal input balance;
    signal input salt;

    // Public inputs
    signal input betAmount;
    signal input balanceCommitment;

    // ── 1. Verify balance commitment ──
    component hasher = Poseidon(2);
    hasher.inputs[0] <== balance;
    hasher.inputs[1] <== salt;
    hasher.out === balanceCommitment;

    // ── 2. Compute difference ──
    signal diff;
    diff <== balance - betAmount;

    // ── 3. Prove diff >= 0 by decomposing into bits ──
    // If diff < 0 in the field, it wraps around to a huge number
    // that won't fit in MAX_BITS bits.
    component bits = Num2Bits(MAX_BITS);
    bits.in <== diff;

    // ── 4. Reconstruct from bits to verify ──
    // Using 2**i instead of 1 << i (Circom doesn't support bit shifts)
    signal reconstructed[MAX_BITS + 1];
    reconstructed[0] <== 0;
    for (var i = 0; i < MAX_BITS; i++) {
        reconstructed[i + 1] <== reconstructed[i] + bits.out[i] * (2**i);
    }
    reconstructed[MAX_BITS] === diff;
}

// ─────────────────────────────────────────────────────────────
// BetProof — Extended: prove bet is within game limits
// ─────────────────────────────────────────────────────────────
template BetProof() {
    var MAX_BITS = 64;

    // Private
    signal input balance;
    signal input salt;

    // Public
    signal input betAmount;
    signal input minBet;
    signal input maxBet;
    signal input balanceCommitment;

    // ── 1. Verify balance commitment ──
    component hasher = Poseidon(2);
    hasher.inputs[0] <== balance;
    hasher.inputs[1] <== salt;
    hasher.out === balanceCommitment;

    // ── 2. balance >= betAmount ──
    signal diff1;
    diff1 <== balance - betAmount;
    component bits1 = Num2Bits(MAX_BITS);
    bits1.in <== diff1;

    // ── 3. betAmount >= minBet ──
    signal diff2;
    diff2 <== betAmount - minBet;
    component bits2 = Num2Bits(MAX_BITS);
    bits2.in <== diff2;

    // ── 4. maxBet >= betAmount ──
    signal diff3;
    diff3 <== maxBet - betAmount;
    component bits3 = Num2Bits(MAX_BITS);
    bits3.in <== diff3;
}

component main {public [betAmount, minBet, maxBet, balanceCommitment]} = BetProof();
