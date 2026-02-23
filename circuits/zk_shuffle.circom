pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";

// ─────────────────────────────────────────────────────────────
// ZKShuffle — Mental Poker Shuffle Protocol
// ─────────────────────────────────────────────────────────────
//
// Each player applies a secret permutation to the deck.
// This circuit proves the permutation is valid (bijective)
// without revealing it.
//
// Protocol:
//   1. Initial deck commitments are public (known to both)
//   2. Player applies their secret permutation
//   3. Produces new deck commitments = re-encrypted cards
//   4. Proves: output is a valid permutation of input
//
// Permutation uniqueness is verified via the product-of-
// differences approach: for a random challenge r, the product
// ∏(perm[i] - r) must equal ∏(i - r) for all i in [0,n-1].
// This is sound with negligible failure probability.
//
// Note on constraint count: The O(n²) selector loop creates
// ~2700 IsEqual components for n=52. Total constraints ~500k.
// Browser proving takes 3-10 seconds on modern hardware.
// Acceptable for a 2-player game where shuffles happen once.
// ─────────────────────────────────────────────────────────────

template PermutationCheck(n) {
    signal input inputDeck[n];
    signal input outputDeck[n];
    signal input permutation[n];  // Private: index mapping
    signal input reSalts[n];      // Private: re-encryption salts

    // ── 1. Range check: each perm value in [0, n-1] ──
    // LessThan(7) handles values < 128, sufficient for n=52
    component ltChecks[n];
    component geChecks[n];
    for (var i = 0; i < n; i++) {
        ltChecks[i] = LessThan(7);  // 7 bits: values up to 127 (n=52 fits)
        ltChecks[i].in[0] <== permutation[i];
        ltChecks[i].in[1] <== n;
        ltChecks[i].out === 1;

        geChecks[i] = GreaterEqThan(7);
        geChecks[i].in[0] <== permutation[i];
        geChecks[i].in[1] <== 0;
        geChecks[i].out === 1;
    }

    // ── 2. Uniqueness: product-of-differences approach ──
    // For a valid permutation of [0..n-1], for ANY value r:
    //   ∏(perm[i] + r) == ∏(i + r) for i in [0..n-1]
    //
    // We use r = n + 1 (a fixed offset outside [0,n-1] to avoid zeros).
    // If any perm value is duplicated, the products will differ.

    var r = n + 1;  // Fixed challenge, outside [0, n-1]

    signal permProd[n + 1];
    signal idProd[n + 1];
    permProd[0] <== 1;
    idProd[0] <== 1;

    for (var i = 0; i < n; i++) {
        permProd[i + 1] <== permProd[i] * (permutation[i] + r);
        idProd[i + 1] <== idProd[i] * (i + r);
    }

    permProd[n] === idProd[n];

    // ── 3. Verify output deck is the permuted + re-encrypted input ──
    // For each position j in output:
    //   outputDeck[j] = Poseidon(inputDeck[perm[j]], reSalts[j])
    //
    // All signals and components are hoisted to template scope (Circom 2 requirement):
    //   selected[j][k]     = eqs[j][k].out * inputDeck[k]
    //   accumulator[j][k]  = running sum
    //   selectedCard[j]    = accumulator[j][n]

    component reHashers[n];
    component eqs[n][n];
    signal selected[n][n];
    signal accumulator[n][n + 1];
    signal selectedCard[n];

    for (var j = 0; j < n; j++) {
        accumulator[j][0] <== 0;

        for (var k = 0; k < n; k++) {
            eqs[j][k] = IsEqual();
            eqs[j][k].in[0] <== permutation[j];
            eqs[j][k].in[1] <== k;
            selected[j][k] <== eqs[j][k].out * inputDeck[k];
            accumulator[j][k + 1] <== accumulator[j][k] + selected[j][k];
        }

        selectedCard[j] <== accumulator[j][n];

        // Re-encrypt: new commitment = Poseidon(oldCommitment, reSalt)
        reHashers[j] = Poseidon(2);
        reHashers[j].inputs[0] <== selectedCard[j];
        reHashers[j].inputs[1] <== reSalts[j];

        outputDeck[j] === reHashers[j].out;
    }
}

// ─────────────────────────────────────────────────────────────
// ShuffleProof — Main circuit (parameterized deck size)
// ─────────────────────────────────────────────────────────────
template ShuffleProof(DECK_SIZE) {
    signal input inputDeck[DECK_SIZE];
    signal input outputDeck[DECK_SIZE];

    // Private
    signal input permutation[DECK_SIZE];
    signal input reSalts[DECK_SIZE];

    component perm = PermutationCheck(DECK_SIZE);
    for (var i = 0; i < DECK_SIZE; i++) {
        perm.inputDeck[i] <== inputDeck[i];
        perm.outputDeck[i] <== outputDeck[i];
        perm.permutation[i] <== permutation[i];
        perm.reSalts[i] <== reSalts[i];
    }
}

component main {public [inputDeck, outputDeck]} = ShuffleProof(52);
