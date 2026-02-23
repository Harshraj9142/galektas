pragma circom 2.1.6;

include "./utils/poseidon_utils.circom";
include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";

// ─────────────────────────────────────────────────────────────
// CardReveal — Showdown reveal proof
// ─────────────────────────────────────────────────────────────
//
// At showdown, proves that the revealed hole cards match the
// original commitments made during the commitment phase.
// Without this, a player could claim different cards than
// what they committed to.
//
// Public inputs:
//   - commitment1, commitment2 (original commitments from contract)
//   - revealedValue1, revealedSuit1 (cards being revealed)
//   - revealedValue2, revealedSuit2
//   - gameId (nullifier: binds proof to this specific game)
//   - roundId (nullifier: prevents replay across rounds)
//
// Private inputs:
//   - salt1, salt2 (blinding factors used during commitment)
//
// The circuit proves:
//   Poseidon(revealedValue, revealedSuit, salt) === commitment
// for both cards. This ensures cards shown at showdown are
// exactly the cards committed earlier.
// ─────────────────────────────────────────────────────────────

template CardReveal() {
    // ── Public inputs ──
    signal input commitment1;
    signal input commitment2;
    signal input revealedValue1;
    signal input revealedSuit1;
    signal input revealedValue2;
    signal input revealedSuit2;
    signal input gameId;     // Nullifier: game session ID
    signal input roundId;    // Nullifier: round within game

    // ── Private inputs ──
    signal input salt1;
    signal input salt2;

    // ── Outputs ──
    signal output nullifier;  // Unique nullifier for this proof

    // ── 1. Validate card ranges ──
    component range1 = CardRangeCheck();
    range1.value <== revealedValue1;
    range1.suit <== revealedSuit1;

    component range2 = CardRangeCheck();
    range2.value <== revealedValue2;
    range2.suit <== revealedSuit2;

    // ── 2. Verify commitment1 matches revealed card 1 ──
    component recompute1 = CardCommitment();
    recompute1.value <== revealedValue1;
    recompute1.suit <== revealedSuit1;
    recompute1.salt <== salt1;
    recompute1.commitment === commitment1;

    // ── 3. Verify commitment2 matches revealed card 2 ──
    component recompute2 = CardCommitment();
    recompute2.value <== revealedValue2;
    recompute2.suit <== revealedSuit2;
    recompute2.salt <== salt2;
    recompute2.commitment === commitment2;

    // ── 4. Ensure cards are different ──
    // Bijective encoding: value * 4 + suit (suits 1-4, values 2-14, no collisions)
    signal card1Id;
    signal card2Id;
    card1Id <== revealedValue1 * 4 + revealedSuit1;
    card2Id <== revealedValue2 * 4 + revealedSuit2;

    component notEqual = IsEqual();
    notEqual.in[0] <== card1Id;
    notEqual.in[1] <== card2Id;
    notEqual.out === 0;

    // ── 5. Compute nullifier ──
    // nullifier = Poseidon(gameId, roundId, commitment1, commitment2)
    // This prevents replaying this proof in a different game/round
    component nullHash = Poseidon(4);
    nullHash.inputs[0] <== gameId;
    nullHash.inputs[1] <== roundId;
    nullHash.inputs[2] <== commitment1;
    nullHash.inputs[3] <== commitment2;
    nullifier <== nullHash.out;
}

component main {public [commitment1, commitment2, revealedValue1, revealedSuit1, revealedValue2, revealedSuit2, gameId, roundId]} = CardReveal();
