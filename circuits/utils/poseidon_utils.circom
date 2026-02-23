pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";

// ─────────────────────────────────────────────
// CardCommitment: Poseidon(value, suit, salt)
// ─────────────────────────────────────────────
template CardCommitment() {
    signal input value;   // 2..14 (2=2, 11=J, 12=Q, 13=K, 14=A)
    signal input suit;    // 1=Diamonds, 2=Clubs, 3=Hearts, 4=Spades
    signal input salt;    // random blinding factor

    signal output commitment;

    component hasher = Poseidon(3);
    hasher.inputs[0] <== value;
    hasher.inputs[1] <== suit;
    hasher.inputs[2] <== salt;

    commitment <== hasher.out;
}

// ─────────────────────────────────────────────
// CardRangeCheck: Ensures card values are valid
// ─────────────────────────────────────────────
template CardRangeCheck() {
    signal input value;
    signal input suit;

    // value in [2, 14]
    component geValue = GreaterEqThan(8);
    geValue.in[0] <== value;
    geValue.in[1] <== 2;
    geValue.out === 1;

    component leValue = LessEqThan(8);
    leValue.in[0] <== value;
    leValue.in[1] <== 14;
    leValue.out === 1;

    // suit in [1, 4]
    component geSuit = GreaterEqThan(8);
    geSuit.in[0] <== suit;
    geSuit.in[1] <== 1;
    geSuit.out === 1;

    component leSuit = LessEqThan(8);
    leSuit.in[0] <== suit;
    leSuit.in[1] <== 4;
    leSuit.out === 1;
}

// ─────────────────────────────────────────────
// MerkleProof: Proves inclusion in a Poseidon
//              Merkle tree of depth D
// ─────────────────────────────────────────────
template MerkleProof(depth) {
    signal input leaf;
    signal input root;
    signal input pathElements[depth];
    signal input pathIndices[depth];

    signal output valid;

    component hashers[depth];
    signal hashes[depth + 1];
    hashes[0] <== leaf;

    signal left[depth];
    signal right[depth];

    for (var i = 0; i < depth; i++) {
        hashers[i] = Poseidon(2);

        // If pathIndices[i] == 0, leaf is on the left
        // If pathIndices[i] == 1, leaf is on the right
        left[i] <== hashes[i] + pathIndices[i] * (pathElements[i] - hashes[i]);
        right[i] <== pathElements[i] + pathIndices[i] * (hashes[i] - pathElements[i]);

        hashers[i].inputs[0] <== left[i];
        hashers[i].inputs[1] <== right[i];

        hashes[i + 1] <== hashers[i].out;
    }

    component rootCheck = IsEqual();
    rootCheck.in[0] <== hashes[depth];
    rootCheck.in[1] <== root;
    valid <== rootCheck.out;
}
