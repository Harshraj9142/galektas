pragma circom 2.1.6;

include "./utils/poseidon_utils.circom";
include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";

// ─────────────────────────────────────────────────────────────
// HoleCardCommitment
// ─────────────────────────────────────────────────────────────
// Proves ownership of 2 hole cards without revealing them.
//
// Public inputs:
//   - commitment1, commitment2 (Poseidon hashes)
//   - deckRoot (Merkle root of the committed deck)
//   - gameId (nullifier: prevents cross-game replay)
//   - roundId (nullifier: prevents cross-round replay)
//
// Private inputs:
//   - card values, suits, salts
//   - Merkle proofs for each card in the deck
// ─────────────────────────────────────────────────────────────

// Merkle depth for 52-card deck: ceil(log2(64)) = 6 (padded to 64)

template HoleCardCommitment() {
    var DECK_DEPTH = 6;
    // ── Private inputs (player's secrets) ──
    signal input card1Value;
    signal input card1Suit;
    signal input card1Salt;

    signal input card2Value;
    signal input card2Suit;
    signal input card2Salt;

    // Merkle proofs for card inclusion in deck
    signal input card1PathElements[DECK_DEPTH];
    signal input card1PathIndices[DECK_DEPTH];
    signal input card2PathElements[DECK_DEPTH];
    signal input card2PathIndices[DECK_DEPTH];

    // ── Public inputs ──
    signal input deckRoot;
    signal input gameId;     // Nullifier: binds proof to this game session
    signal input roundId;    // Nullifier: binds proof to this round

    // ── Outputs (public) ──
    signal output commitment1;
    signal output commitment2;
    signal output nullifier;  // Single-use nullifier

    // ── 1. Validate card ranges ──
    component range1 = CardRangeCheck();
    range1.value <== card1Value;
    range1.suit <== card1Suit;

    component range2 = CardRangeCheck();
    range2.value <== card2Value;
    range2.suit <== card2Suit;

    // ── 2. Compute commitments ──
    component commit1 = CardCommitment();
    commit1.value <== card1Value;
    commit1.suit <== card1Suit;
    commit1.salt <== card1Salt;
    commitment1 <== commit1.commitment;

    component commit2 = CardCommitment();
    commit2.value <== card2Value;
    commit2.suit <== card2Suit;
    commit2.salt <== card2Salt;
    commitment2 <== commit2.commitment;

    // ── 3. Prove cards exist in the deck ──
    component merkle1 = MerkleProof(DECK_DEPTH);
    merkle1.leaf <== commitment1;
    merkle1.root <== deckRoot;
    for (var i = 0; i < DECK_DEPTH; i++) {
        merkle1.pathElements[i] <== card1PathElements[i];
        merkle1.pathIndices[i] <== card1PathIndices[i];
    }
    merkle1.valid === 1;

    component merkle2 = MerkleProof(DECK_DEPTH);
    merkle2.leaf <== commitment2;
    merkle2.root <== deckRoot;
    for (var i = 0; i < DECK_DEPTH; i++) {
        merkle2.pathElements[i] <== card2PathElements[i];
        merkle2.pathIndices[i] <== card2PathIndices[i];
    }
    merkle2.valid === 1;

    // ── 4. Ensure cards are different ──
    // Bijective encoding: value * 4 + suit (suits 1-4, values 2-14, no collisions)
    signal card1Id;
    signal card2Id;
    card1Id <== card1Value * 4 + card1Suit;
    card2Id <== card2Value * 4 + card2Suit;

    component notEqual = IsEqual();
    notEqual.in[0] <== card1Id;
    notEqual.in[1] <== card2Id;
    notEqual.out === 0;  // Must NOT be equal

    // ── 5. Compute nullifier (prevents replay) ──
    // nullifier = Poseidon(gameId, roundId, card1Salt, card2Salt)
    // Unique per game, per round, per player (salts are player-specific)
    component nullHash = Poseidon(4);
    nullHash.inputs[0] <== gameId;
    nullHash.inputs[1] <== roundId;
    nullHash.inputs[2] <== card1Salt;
    nullHash.inputs[3] <== card2Salt;
    nullifier <== nullHash.out;
}

component main {public [deckRoot, gameId, roundId]} = HoleCardCommitment();
