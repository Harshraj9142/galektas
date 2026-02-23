pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";
include "./utils/poseidon_utils.circom";

// ─────────────────────────────────────────────────────────────
// Texas Hold'em Hand Evaluator
// ─────────────────────────────────────────────────────────────
//
// Given 2 hole cards + 5 community cards = 7 cards total,
// determine the best 5-card poker hand rank.
//
// Hand rankings (encoded as integer):
//   9 = Straight Flush (includes Royal Flush)
//   7 = Four of a Kind
//   6 = Full House
//   5 = Flush
//   4 = Straight
//   3 = Three of a Kind
//   2 = Two Pair
//   1 = One Pair
//   0 = High Card
// ─────────────────────────────────────────────────────────────

// Helper: Count how many times a value appears
template ValueCounter(n) {
    signal input values[n];
    signal input target;
    signal output count;

    signal matches[n];
    signal acc[n + 1];
    acc[0] <== 0;

    component eqs[n];
    for (var i = 0; i < n; i++) {
        eqs[i] = IsEqual();
        eqs[i].in[0] <== values[i];
        eqs[i].in[1] <== target;
        matches[i] <== eqs[i].out;
        acc[i + 1] <== acc[i] + matches[i];
    }
    count <== acc[n];
}

// Helper: Check if a suit appears 5+ times (flush)
// Fix: hoist `component ge` out of for-loop — declared as array at template scope
template FlushDetector() {
    signal input suits[7];
    signal output isFlush;
    signal output flushSuit;

    component counters[4];
    component ge[4];          // hoisted from loop body
    signal flushFlags[4];
    signal suitValues[4];

    for (var s = 0; s < 4; s++) {
        counters[s] = ValueCounter(7);
        for (var i = 0; i < 7; i++) {
            counters[s].values[i] <== suits[i];
        }
        counters[s].target <== s + 1;

        ge[s] = GreaterEqThan(8);
        ge[s].in[0] <== counters[s].count;
        ge[s].in[1] <== 5;
        flushFlags[s] <== ge[s].out;
        suitValues[s] <== flushFlags[s] * (s + 1);
    }

    isFlush <== flushFlags[0] + flushFlags[1] + flushFlags[2] + flushFlags[3];
    flushSuit <== suitValues[0] + suitValues[1] + suitValues[2] + suitValues[3];
}

// Sort 7 values descending
// Fix: hoist component gt[21], signal diff[21], newA[21], newB[21] to template scope
template Sort7Desc() {
    signal input values[7];
    signal output sorted[7];

    // 22 = 21 swap steps + initial state
    signal intermediate[22][7];

    for (var i = 0; i < 7; i++) {
        intermediate[0][i] <== values[i];
    }

    // Bubble sort: 6 passes, 21 swap steps total
    var swapPairs[21][2];
    var idx = 0;
    for (var pass = 0; pass < 6; pass++) {
        for (var i = 0; i < 6 - pass; i++) {
            swapPairs[idx][0] = i;
            swapPairs[idx][1] = i + 1;
            idx++;
        }
    }

    // Hoist all signal/component declarations outside the loop
    component gt[21];
    signal diff[21];
    signal newA[21];
    signal newB[21];

    for (var step = 0; step < 21; step++) {
        var a = swapPairs[step][0];
        var b = swapPairs[step][1];

        gt[step] = GreaterThan(8);
        gt[step].in[0] <== intermediate[step][a];
        gt[step].in[1] <== intermediate[step][b];

        diff[step] <== intermediate[step][a] - intermediate[step][b];
        newA[step] <== gt[step].out * diff[step] + intermediate[step][b];
        newB[step] <== intermediate[step][a] - gt[step].out * diff[step];

        for (var i = 0; i < 7; i++) {
            if (i == a) {
                intermediate[step + 1][i] <== newA[step];
            } else if (i == b) {
                intermediate[step + 1][i] <== newB[step];
            } else {
                intermediate[step + 1][i] <== intermediate[step][i];
            }
        }
    }

    for (var i = 0; i < 7; i++) {
        sorted[i] <== intermediate[21][i];
    }
}

// ─────────────────────────────────────────────────────────────
// Deduplicate sorted values: extract unique values in desc order
// Fix: hoist `signal notDup[6]` to template scope
// ─────────────────────────────────────────────────────────────
template Dedup7() {
    signal input sorted[7];
    signal output unique[7];
    signal output uniqueCount;

    unique[0] <== sorted[0];
    signal countAcc[8];
    countAcc[0] <== 0;
    countAcc[1] <== 1;

    component dupCheck[6];
    signal notDup[6];   // hoisted from loop body

    for (var i = 1; i < 7; i++) {
        dupCheck[i - 1] = IsEqual();
        dupCheck[i - 1].in[0] <== sorted[i];
        dupCheck[i - 1].in[1] <== sorted[i - 1];
        notDup[i - 1] <== 1 - dupCheck[i - 1].out;
        unique[i] <== notDup[i - 1] * sorted[i];
        countAcc[i + 1] <== countAcc[i] + notDup[i - 1];
    }
    uniqueCount <== countAcc[7];
}

// ─────────────────────────────────────────────────────────────
// StraightDetector — checks for straights in deduped desc values
// Fix: hoist allOne[3][5], ddiff[3][4], wAll[4][4], wdiff[4][3]
// ─────────────────────────────────────────────────────────────
template StraightDetector7() {
    signal input sorted[7];
    signal output hasStraight;
    signal output straightHigh;

    component dedup = Dedup7();
    for (var i = 0; i < 7; i++) {
        dedup.sorted[i] <== sorted[i];
    }

    signal windowHits[3];
    component consecEqs[3][4];
    signal allOne[3][5];    // hoisted: allOne[start][d+1]
    signal ddiff[3][4];     // hoisted: ddiff[start][d]

    for (var start = 0; start < 3; start++) {
        allOne[start][0] <== 1;
        for (var d = 0; d < 4; d++) {
            consecEqs[start][d] = IsEqual();
            ddiff[start][d] <== dedup.unique[start + d] - dedup.unique[start + d + 1];
            consecEqs[start][d].in[0] <== ddiff[start][d];
            consecEqs[start][d].in[1] <== 1;
            allOne[start][d + 1] <== allOne[start][d] * consecEqs[start][d].out;
        }
        windowHits[start] <== allOne[start][4];
    }

    component aceCheck = IsEqual();
    aceCheck.in[0] <== dedup.unique[0];
    aceCheck.in[1] <== 14;

    signal wheelChecks[4];
    component wheelStart[4];
    component wheelConsec[4][3];
    signal wAll[4][4];    // hoisted: wAll[start-1][d+1]
    signal wdiff[4][3];   // hoisted: wdiff[start-1][d]

    for (var start = 1; start < 5; start++) {
        wheelStart[start - 1] = IsEqual();
        wheelStart[start - 1].in[0] <== dedup.unique[start];
        wheelStart[start - 1].in[1] <== 5;

        wAll[start - 1][0] <== wheelStart[start - 1].out;

        for (var d = 0; d < 3; d++) {
            if (start + d + 1 < 7) {
                wheelConsec[start - 1][d] = IsEqual();
                wdiff[start - 1][d] <== dedup.unique[start + d] - dedup.unique[start + d + 1];
                wheelConsec[start - 1][d].in[0] <== wdiff[start - 1][d];
                wheelConsec[start - 1][d].in[1] <== 1;
                wAll[start - 1][d + 1] <== wAll[start - 1][d] * wheelConsec[start - 1][d].out;
            } else {
                wAll[start - 1][d + 1] <== 0;
            }
        }
        wheelChecks[start - 1] <== wAll[start - 1][3];
    }

    signal isWheel;
    signal wheelSum;
    wheelSum <== wheelChecks[0] + wheelChecks[1] + wheelChecks[2] + wheelChecks[3];
    component hasWheel = GreaterEqThan(8);
    hasWheel.in[0] <== wheelSum;
    hasWheel.in[1] <== 1;
    isWheel <== aceCheck.out * hasWheel.out;

    signal regularSum;
    regularSum <== windowHits[0] + windowHits[1] + windowHits[2];
    component hasRegular = GreaterEqThan(8);
    hasRegular.in[0] <== regularSum + isWheel;
    hasRegular.in[1] <== 1;
    hasStraight <== hasRegular.out;

    signal regHigh;
    // Each product is a separate quadratic, then summed linearly
    signal notW0;         notW0        <== 1 - windowHits[0];
    signal notW1;         notW1        <== 1 - windowHits[1];
    signal notW0xW1;      notW0xW1     <== notW0 * windowHits[1];
    signal notW0xNotW1;   notW0xNotW1  <== notW0 * notW1;
    signal notW01xW2;     notW01xW2    <== notW0xNotW1 * windowHits[2];
    signal term0; term0 <== windowHits[0]  * dedup.unique[0];
    signal term1; term1 <== notW0xW1       * dedup.unique[1];
    signal term2; term2 <== notW01xW2      * dedup.unique[2];
    regHigh <== term0 + term1 + term2;

    signal wheelHigh;
    // isWheel * notW0 * notW1 * (1-windowHits[2]) * 5 — broken into pairs
    // Step 1: notW0 already defined; step 2: notW1 already defined
    signal notW2;             notW2          <== 1 - windowHits[2];
    signal notW0xNotW1b;      notW0xNotW1b   <== notW0 * notW1;
    signal notW012;           notW012        <== notW0xNotW1b * notW2;
    signal isWheelXnotW012;   isWheelXnotW012 <== isWheel * notW012;
    wheelHigh <== isWheelXnotW012 * 5;

    straightHigh <== regHigh + wheelHigh;
}

// ─────────────────────────────────────────────────────────────
// HandCompare — Main circuit
// Fix: hoist component isPair[13], isTrip[13], isQuad[13]
// ─────────────────────────────────────────────────────────────
template HandCompare() {
    signal input holeValue1;
    signal input holeSuit1;
    signal input holeSalt1;
    signal input holeValue2;
    signal input holeSuit2;
    signal input holeSalt2;

    signal input communityValues[5];
    signal input communitySuits[5];

    signal input claimedRank;
    signal input highCard;

    signal input commitment1;
    signal input commitment2;

    // ── 1. Verify hole card commitments ──
    component commit1 = CardCommitment();
    commit1.value <== holeValue1;
    commit1.suit <== holeSuit1;
    commit1.salt <== holeSalt1;
    commit1.commitment === commitment1;

    component commit2 = CardCommitment();
    commit2.value <== holeValue2;
    commit2.suit <== holeSuit2;
    commit2.salt <== holeSalt2;
    commit2.commitment === commitment2;

    // ── 2. Validate card ranges ──
    component range1 = CardRangeCheck();
    range1.value <== holeValue1;
    range1.suit <== holeSuit1;

    component range2 = CardRangeCheck();
    range2.value <== holeValue2;
    range2.suit <== holeSuit2;

    // ── 3. Build the full 7-card hand ──
    signal allValues[7];
    signal allSuits[7];
    allValues[0] <== holeValue1;
    allValues[1] <== holeValue2;
    allSuits[0] <== holeSuit1;
    allSuits[1] <== holeSuit2;
    for (var i = 0; i < 5; i++) {
        allValues[i + 2] <== communityValues[i];
        allSuits[i + 2] <== communitySuits[i];
    }

    // ── 4. Sort values descending ──
    component sorter = Sort7Desc();
    for (var i = 0; i < 7; i++) {
        sorter.values[i] <== allValues[i];
    }

    // ── 5. Count pairs, trips, quads ──
    // Hoist isPair, isTrip, isQuad components to template scope
    component valueCounts[13];
    component isPair[13];
    component isTrip[13];
    component isQuad[13];
    signal pairCount[14];
    signal tripCount[14];
    signal quadCount[14];
    pairCount[0] <== 0;
    tripCount[0] <== 0;
    quadCount[0] <== 0;

    for (var v = 0; v < 13; v++) {
        valueCounts[v] = ValueCounter(7);
        for (var i = 0; i < 7; i++) {
            valueCounts[v].values[i] <== allValues[i];
        }
        valueCounts[v].target <== v + 2;

        isPair[v] = IsEqual();
        isPair[v].in[0] <== valueCounts[v].count;
        isPair[v].in[1] <== 2;
        pairCount[v + 1] <== pairCount[v] + isPair[v].out;

        isTrip[v] = IsEqual();
        isTrip[v].in[0] <== valueCounts[v].count;
        isTrip[v].in[1] <== 3;
        tripCount[v + 1] <== tripCount[v] + isTrip[v].out;

        isQuad[v] = IsEqual();
        isQuad[v].in[0] <== valueCounts[v].count;
        isQuad[v].in[1] <== 4;
        quadCount[v + 1] <== quadCount[v] + isQuad[v].out;
    }

    // ── 6. Detect flush ──
    component flushDet = FlushDetector();
    for (var i = 0; i < 7; i++) {
        flushDet.suits[i] <== allSuits[i];
    }

    // ── 7. Detect straight ──
    component straightDet = StraightDetector7();
    for (var i = 0; i < 7; i++) {
        straightDet.sorted[i] <== sorter.sorted[i];
    }

    // ── 8. Compute actual rank ──
    // All products must be strictly quadratic (at most 2 signals × 2 signals).
    // Decompose triple/quad products into chains of quadratic intermediates.

    signal hasQuads;
    component quadBool = GreaterEqThan(8);
    quadBool.in[0] <== quadCount[13];
    quadBool.in[1] <== 1;
    hasQuads <== quadBool.out;

    signal hasTrips;
    component tripBool = GreaterEqThan(8);
    tripBool.in[0] <== tripCount[13];
    tripBool.in[1] <== 1;
    hasTrips <== tripBool.out;

    signal hasPair;
    component pairBool = GreaterEqThan(8);
    pairBool.in[0] <== pairCount[13];
    pairBool.in[1] <== 1;
    hasPair <== pairBool.out;

    signal hasTwoPair;
    component twoPairBool = GreaterEqThan(8);
    twoPairBool.in[0] <== pairCount[13];
    twoPairBool.in[1] <== 2;
    hasTwoPair <== twoPairBool.out;

    signal hasFullHouse;
    hasFullHouse <== hasTrips * hasPair;

    signal hasStraightFlush;
    hasStraightFlush <== flushDet.isFlush * straightDet.hasStraight;

    // Derived NOT signals
    signal notSF;       notSF      <== 1 - hasStraightFlush;
    signal notQuads;    notQuads   <== 1 - hasQuads;
    signal notFH;       notFH      <== 1 - hasFullHouse;
    signal notFlush;    notFlush   <== 1 - flushDet.isFlush;
    signal notTrips;    notTrips   <== 1 - hasTrips;
    signal notTwoPair;  notTwoPair <== 1 - hasTwoPair;

    // r9 = 9 * hasStraightFlush  (linear — ok)
    signal r9;  r9 <== 9 * hasStraightFlush;

    // r7 = 7 * hasQuads * notSF
    signal r7q; r7q <== hasQuads * notSF;
    signal r7;  r7  <== 7 * r7q;

    // r6 = 6 * hasFullHouse * notQuads * notSF
    signal r6a; r6a <== hasFullHouse * notQuads;
    signal r6b; r6b <== r6a * notSF;
    signal r6;  r6  <== 6 * r6b;

    // r5 = 5 * flush * notSF * notFH * notQuads
    signal r5a; r5a <== flushDet.isFlush * notSF;
    signal r5b; r5b <== r5a * notFH;
    signal r5c; r5c <== r5b * notQuads;
    signal r5;  r5  <== 5 * r5c;

    // r4 = 4 * straight * notSF * notFH * notQuads * notFlush
    signal r4a; r4a <== straightDet.hasStraight * notSF;
    signal r4b; r4b <== r4a * notFH;
    signal r4c; r4c <== r4b * notQuads;
    signal r4d; r4d <== r4c * notFlush;
    signal r4;  r4  <== 4 * r4d;

    // r3 = 3 * hasTrips * notFH * notQuads * notSF
    signal r3a; r3a <== hasTrips * notFH;
    signal r3b; r3b <== r3a * notQuads;
    signal r3c; r3c <== r3b * notSF;
    signal r3;  r3  <== 3 * r3c;

    // r2 = 2 * hasTwoPair * notTrips * notQuads * notSF
    signal r2a; r2a <== hasTwoPair * notTrips;
    signal r2b; r2b <== r2a * notQuads;
    signal r2c; r2c <== r2b * notSF;
    signal r2;  r2  <== 2 * r2c;

    // r1 = 1 * hasPair * notTwoPair * notTrips * notQuads * notSF
    signal r1a; r1a <== hasPair * notTwoPair;
    signal r1b; r1b <== r1a * notTrips;
    signal r1c; r1c <== r1b * notQuads;
    signal r1d; r1d <== r1c * notSF;
    signal r1;  r1  <== r1d;  // coefficient is 1

    signal computedRank;
    computedRank <== r9 + r7 + r6 + r5 + r4 + r3 + r2 + r1;

    // ── 9. CONSTRAIN claimedRank to match computed rank ──
    claimedRank === computedRank;

    // ── 10. Verify high card ──
    highCard === sorter.sorted[0];
}

component main {public [communityValues, communitySuits, claimedRank, highCard, commitment1, commitment2]} = HandCompare();
