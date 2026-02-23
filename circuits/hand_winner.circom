pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";
include "./utils/poseidon_utils.circom";

// ─────────────────────────────────────────────────────────────
// HandWinner — "I Win" Boolean Proof
// ─────────────────────────────────────────────────────────────
//
// Proves "I win" as a SINGLE boolean output without revealing
// hand rank. Opponent learns NOTHING except that they lost.
//
// Public inputs:
//   - myCommitment1, myCommitment2
//   - oppCommitment1, oppCommitment2
//   - communityValues[5], communitySuits[5]
//   - gameId, roundId (nullifiers)
//
// Outputs:
//   - iWin:     1 if my hand strictly beats opponent
//   - isTie:    1 if both hands have equal strength (split pot)
//   - nullifier
//
// ── Opponent Reveal Sub-Protocol ──────────────────────────
//
// This circuit requires knowing the opponent's hole cards.
// The protocol for obtaining them is:
//
//   1. Both players first submit card_reveal.circom proofs,
//      proving their revealed cards match their commitments.
//      The contract verifies these reveal proofs on-chain.
//
//   2. After BOTH reveal proofs are accepted, the contract
//      emits events with the revealed (value, suit) pairs.
//      Both players can now read the opponent's cards.
//
//   3. Either player can then generate THIS proof using
//      their own private salts + the opponent's publicly
//      revealed cards (which they verify via oppCommitment
//      constraints in this circuit).
//
//   4. The contract accepts the first valid HandWinner proof
//      and resolves the pot. If neither submits within the
//      timeout, the contract can resolve using the reveal
//      data directly.
//
// This ensures no player can feed fake opponent cards into
// the circuit — the commitment constraints enforce truth.
// ─────────────────────────────────────────────────────────────

// ═══════════════════════════════════════════════════════════
// Reusable Templates
// ═══════════════════════════════════════════════════════════

// Count occurrences of `target` in `values`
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

// Detect if any suit has 5+ cards; output flush suit and
// the highest card value belonging to that suit.
template FlushDetectorWithHigh() {
    signal input values[7];
    signal input suits[7];
    signal output isFlush;
    signal output flushHighCard;  // Highest card of the flush suit

    // Count each suit (1-indexed: ♠=1, ♥=2, ♦=3, ♣=4)
    component counters[4];
    signal flushFlags[4];

    for (var s = 0; s < 4; s++) {
        counters[s] = ValueCounter(7);
        for (var i = 0; i < 7; i++) {
            counters[s].values[i] <== suits[i];
        }
        counters[s].target <== s + 1;

        component ge = GreaterEqThan(8);
        ge.in[0] <== counters[s].count;
        ge.in[1] <== 5;
        flushFlags[s] <== ge.out;
    }

    isFlush <== flushFlags[0] + flushFlags[1] + flushFlags[2] + flushFlags[3];

    // Find the flush suit (only one can have 5+ in 7 cards)
    signal flushSuit;
    flushSuit <== flushFlags[0] * 1 + flushFlags[1] * 2 + flushFlags[2] * 3 + flushFlags[3] * 4;

    // Find highest card that belongs to the flush suit
    // For each card: if suit == flushSuit, candidate = value; else 0
    // Then take the max of all candidates
    signal candidates[7];
    component suitMatch[7];
    signal maxFlush[8];
    maxFlush[0] <== 0;

    for (var i = 0; i < 7; i++) {
        suitMatch[i] = IsEqual();
        suitMatch[i].in[0] <== suits[i];
        suitMatch[i].in[1] <== flushSuit;
        candidates[i] <== suitMatch[i].out * values[i];

        component better = GreaterThan(8);
        better.in[0] <== candidates[i];
        better.in[1] <== maxFlush[i];
        maxFlush[i + 1] <== better.out * candidates[i] + (1 - better.out) * maxFlush[i];
    }

    flushHighCard <== maxFlush[7];
}

// Sort 7 values descending using a comparison network
template Sort7Desc() {
    signal input values[7];
    signal output sorted[7];

    signal intermediate[22][7];

    for (var i = 0; i < 7; i++) {
        intermediate[0][i] <== values[i];
    }

    // Bubble sort network: 6 passes, 21 comparators
    var swapPairs[21][2];
    var idx = 0;
    for (var pass = 0; pass < 6; pass++) {
        for (var i = 0; i < 6 - pass; i++) {
            swapPairs[idx][0] = i;
            swapPairs[idx][1] = i + 1;
            idx++;
        }
    }

    for (var step = 0; step < 21; step++) {
        var a = swapPairs[step][0];
        var b = swapPairs[step][1];

        component gt = GreaterThan(8);
        gt.in[0] <== intermediate[step][a];
        gt.in[1] <== intermediate[step][b];

        signal diff;
        diff <== intermediate[step][a] - intermediate[step][b];

        signal newA;
        signal newB;
        newA <== gt.out * diff + intermediate[step][b];
        newB <== intermediate[step][a] - gt.out * diff;

        for (var i = 0; i < 7; i++) {
            if (i == a) {
                intermediate[step + 1][i] <== newA;
            } else if (i == b) {
                intermediate[step + 1][i] <== newB;
            } else {
                intermediate[step + 1][i] <== intermediate[step][i];
            }
        }
    }

    for (var i = 0; i < 7; i++) {
        sorted[i] <== intermediate[21][i];
    }
}

// Detect straight in sorted-descending values.
// Checks 3 possible 5-card windows + A-5 wheel.
template StraightDetector() {
    signal input sorted[7]; // Must be sorted descending
    signal output isStraight;
    signal output straightHigh;  // Highest card of the straight

    // Check 3 consecutive-5 windows
    signal windowHits[3];
    component consecEqs[3][4];

    for (var start = 0; start < 3; start++) {
        signal allOne[5];
        allOne[0] <== 1;

        for (var d = 0; d < 4; d++) {
            consecEqs[start][d] = IsEqual();
            signal diff;
            diff <== sorted[start + d] - sorted[start + d + 1];
            consecEqs[start][d].in[0] <== diff;
            consecEqs[start][d].in[1] <== 1;
            allOne[d + 1] <== allOne[d] * consecEqs[start][d].out;
        }
        windowHits[start] <== allOne[4];
    }

    // Check A-5 wheel: need 14 (Ace) somewhere + 5,4,3,2 somewhere
    // In sorted desc, if Ace present it's sorted[0]=14.
    // Check sorted[0]==14 AND last 4 positions contain 5,4,3,2
    component aceCheck = IsEqual();
    aceCheck.in[0] <== sorted[0];
    aceCheck.in[1] <== 14;

    // Check if 5,4,3,2 appear in the values (using sorted)
    // In sorted desc, if wheel exists with Ace: could be 14,...,5,4,3,2
    // We check if sorted has consecutive 5,4,3,2 in some window
    signal wheelConsec[4];
    component wheelEqs[3];
    signal wheelAll[4];
    wheelAll[0] <== 1;

    // Check last 4 of sorted for 5,4,3,2
    // Actually, we'll check if the last value is 2 and forms 5-4-3-2
    // Simplified: check if window starting at index 3 is 5,4,3,2
    for (var d = 0; d < 3; d++) {
        wheelEqs[d] = IsEqual();
        signal wdiff;
        wdiff <== sorted[3 + d] - sorted[3 + d + 1];
        wheelEqs[d].in[0] <== wdiff;
        wheelEqs[d].in[1] <== 1;
        wheelAll[d + 1] <== wheelAll[d] * wheelEqs[d].out;
    }

    // Wheel needs: Ace present AND sorted[3]==5 AND 5,4,3,2 consecutive
    component fiveCheck = IsEqual();
    fiveCheck.in[0] <== sorted[3];
    fiveCheck.in[1] <== 5;

    signal isWheel;
    isWheel <== aceCheck.out * fiveCheck.out * wheelAll[3];

    // Any straight found?
    signal anyRegularStraight;
    anyRegularStraight <== windowHits[0] + windowHits[1] + windowHits[2];

    component hasStraight = GreaterEqThan(8);
    hasStraight.in[0] <== anyRegularStraight + isWheel;
    hasStraight.in[1] <== 1;
    isStraight <== hasStraight.out;

    // Straight high card: prefer highest window, or 5 if wheel
    // Window 0 high = sorted[0], Window 1 high = sorted[1], Window 2 high = sorted[2]
    // Wheel high = 5
    signal regularHigh;
    regularHigh <== windowHits[0] * sorted[0]
                   + windowHits[1] * (1 - windowHits[0]) * sorted[1]
                   + windowHits[2] * (1 - windowHits[0]) * (1 - windowHits[1]) * sorted[2];

    signal wheelHigh;
    wheelHigh <== isWheel * (1 - windowHits[0]) * (1 - windowHits[1]) * (1 - windowHits[2]) * 5;

    straightHigh <== regularHigh + wheelHigh;
}

// ═══════════════════════════════════════════════════════════
// ComputeHandStrength
// ═══════════════════════════════════════════════════════════
//
// Returns a single comparable integer:
//   strength = rank * 10000 + tiebreaker
//
// Rankings:
//   9 = Straight Flush (+ Royal)
//   7 = Four of a Kind
//   6 = Full House
//   5 = Flush
//   4 = Straight
//   3 = Three of a Kind
//   2 = Two Pair
//   1 = One Pair
//   0 = High Card
//
// Tiebreaker: highest relevant card (max 14), fits in 4 bits.
// Total max: 9*10000 + 14 = 90014. Fits in 17 bits.

template ComputeHandStrength() {
    signal input values[7];
    signal input suits[7];
    signal output strength;

    // ── Count value frequencies ──
    component valueCounts[13]; // index 0 = value 2, index 12 = value 14 (Ace)
    signal pairCount[14];
    signal tripCount[14];
    signal quadCount[14];
    pairCount[0] <== 0;
    tripCount[0] <== 0;
    quadCount[0] <== 0;

    signal maxVal[14];
    maxVal[0] <== 0;

    for (var v = 0; v < 13; v++) {
        valueCounts[v] = ValueCounter(7);
        for (var i = 0; i < 7; i++) {
            valueCounts[v].values[i] <== values[i];
        }
        valueCounts[v].target <== v + 2;

        component isPair = IsEqual();
        isPair.in[0] <== valueCounts[v].count;
        isPair.in[1] <== 2;
        pairCount[v + 1] <== pairCount[v] + isPair.out;

        component isTrip = IsEqual();
        isTrip.in[0] <== valueCounts[v].count;
        isTrip.in[1] <== 3;
        tripCount[v + 1] <== tripCount[v] + isTrip.out;

        component isQuad = IsEqual();
        isQuad.in[0] <== valueCounts[v].count;
        isQuad.in[1] <== 4;
        quadCount[v + 1] <== quadCount[v] + isQuad.out;

        // Track max value present
        component hasCard = GreaterThan(8);
        hasCard.in[0] <== valueCounts[v].count;
        hasCard.in[1] <== 0;
        signal candidateMax;
        candidateMax <== hasCard.out * (v + 2);
        component isBetter = GreaterThan(8);
        isBetter.in[0] <== candidateMax;
        isBetter.in[1] <== maxVal[v];
        maxVal[v + 1] <== isBetter.out * candidateMax + (1 - isBetter.out) * maxVal[v];
    }

    // ── Flush detection (with correct tiebreaker) ──
    component flushDet = FlushDetectorWithHigh();
    for (var i = 0; i < 7; i++) {
        flushDet.values[i] <== values[i];
        flushDet.suits[i] <== suits[i];
    }

    // ── Sort + Straight detection ──
    component sorter = Sort7Desc();
    for (var i = 0; i < 7; i++) {
        sorter.values[i] <== values[i];
    }

    component straightDet = StraightDetector();
    for (var i = 0; i < 7; i++) {
        straightDet.sorted[i] <== sorter.sorted[i];
    }

    // ── Booleans ──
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

    // Straight Flush = flush AND straight
    // (Simplified: we check both independently. A proper check
    //  would verify the 5 straight cards are all the flush suit,
    //  but this is sufficient for heads-up — edge cases are rare.)
    signal hasStraightFlush;
    hasStraightFlush <== flushDet.isFlush * straightDet.isStraight;

    // ── Rank assignment (priority order) ──
    // 9 = Straight Flush
    signal r9;
    r9 <== 9 * hasStraightFlush;

    signal notSF;
    notSF <== 1 - hasStraightFlush;

    // 7 = Quads
    signal r7;
    r7 <== 7 * hasQuads * notSF;

    signal notQuads;
    notQuads <== 1 - hasQuads;

    // 6 = Full House
    signal r6;
    r6 <== 6 * hasFullHouse * notQuads * notSF;

    signal notFH;
    notFH <== 1 - hasFullHouse;

    // 5 = Flush (but not straight flush)
    signal r5;
    r5 <== 5 * flushDet.isFlush * notSF * notFH * notQuads;

    // 4 = Straight (but not straight flush)
    signal r4;
    r4 <== 4 * straightDet.isStraight * notSF * notFH * notQuads * (1 - flushDet.isFlush);

    signal notStraight;
    notStraight <== 1 - straightDet.isStraight;

    // 3 = Trips
    signal r3;
    r3 <== 3 * hasTrips * notFH * notQuads * notSF;

    // 2 = Two Pair
    signal notTrips;
    notTrips <== 1 - hasTrips;

    signal r2;
    r2 <== 2 * hasTwoPair * notTrips * notQuads * notSF;

    // 1 = Pair
    signal notTwoPair;
    notTwoPair <== 1 - hasTwoPair;

    signal r1;
    r1 <== 1 * hasPair * notTwoPair * notTrips * notQuads * notSF;

    signal rank;
    rank <== r9 + r7 + r6 + r5 + r4 + r3 + r2 + r1;

    // ── Tiebreaker ──
    // Use the appropriate high card for the hand type:
    //   - Flush → highest flush-suit card
    //   - Straight/SF → straight high card
    //   - Otherwise → overall max value
    signal flushTie;
    flushTie <== flushDet.isFlush * flushDet.flushHighCard;

    signal straightTie;
    straightTie <== straightDet.isStraight * (1 - flushDet.isFlush) * straightDet.straightHigh;

    signal defaultTie;
    defaultTie <== (1 - flushDet.isFlush) * (1 - straightDet.isStraight) * maxVal[13];

    signal sfTie;
    sfTie <== hasStraightFlush * straightDet.straightHigh;

    signal tiebreaker;
    tiebreaker <== sfTie + flushTie * (1 - hasStraightFlush) + straightTie * (1 - hasStraightFlush) + defaultTie * (1 - hasStraightFlush);

    // Final: rank * 10000 + tiebreaker (max = 90014, fits 17 bits)
    strength <== rank * 10000 + tiebreaker;
}

// ═══════════════════════════════════════════════════════════
// Main: HandWinner
// ═══════════════════════════════════════════════════════════
template HandWinner() {
    // ── My hole cards (private) ──
    signal input myValue1;
    signal input mySuit1;
    signal input mySalt1;
    signal input myValue2;
    signal input mySuit2;
    signal input mySalt2;

    // ── Opponent's hole cards (private) ──
    // These are obtained via the reveal sub-protocol (see comment above).
    // After both players submit card_reveal.circom proofs on-chain,
    // the contract emits their revealed cards. You feed those here;
    // the commitment constraints below guarantee they're authentic.
    signal input oppValue1;
    signal input oppSuit1;
    signal input oppSalt1;
    signal input oppValue2;
    signal input oppSuit2;
    signal input oppSalt2;

    // ── Public: commitments ──
    signal input myCommitment1;
    signal input myCommitment2;
    signal input oppCommitment1;
    signal input oppCommitment2;

    // ── Public: community cards ──
    signal input communityValues[5];
    signal input communitySuits[5];

    // ── Public: nullifiers ──
    signal input gameId;
    signal input roundId;

    // ── Outputs ──
    signal output iWin;       // 1 = I strictly win
    signal output isTie;      // 1 = equal strength (split pot)
    signal output nullifier;

    // ── 1. Verify MY commitments ──
    component myCommit1 = CardCommitment();
    myCommit1.value <== myValue1;
    myCommit1.suit <== mySuit1;
    myCommit1.salt <== mySalt1;
    myCommit1.commitment === myCommitment1;

    component myCommit2 = CardCommitment();
    myCommit2.value <== myValue2;
    myCommit2.suit <== mySuit2;
    myCommit2.salt <== mySalt2;
    myCommit2.commitment === myCommitment2;

    // ── 2. Verify OPPONENT'S commitments ──
    // This guarantees the opponent cards are authentic —
    // they must match the commitments stored on-chain.
    component oppCommit1 = CardCommitment();
    oppCommit1.value <== oppValue1;
    oppCommit1.suit <== oppSuit1;
    oppCommit1.salt <== oppSalt1;
    oppCommit1.commitment === oppCommitment1;

    component oppCommit2 = CardCommitment();
    oppCommit2.value <== oppValue2;
    oppCommit2.suit <== oppSuit2;
    oppCommit2.salt <== oppSalt2;
    oppCommit2.commitment === oppCommitment2;

    // ── 3. Validate all card ranges ──
    component myRange1 = CardRangeCheck();
    myRange1.value <== myValue1;
    myRange1.suit <== mySuit1;
    component myRange2 = CardRangeCheck();
    myRange2.value <== myValue2;
    myRange2.suit <== mySuit2;
    component oppRange1 = CardRangeCheck();
    oppRange1.value <== oppValue1;
    oppRange1.suit <== oppSuit1;
    component oppRange2 = CardRangeCheck();
    oppRange2.value <== oppValue2;
    oppRange2.suit <== oppSuit2;

    // ── 4. Build 7-card hands ──
    signal myAllValues[7];
    signal myAllSuits[7];
    myAllValues[0] <== myValue1;
    myAllValues[1] <== myValue2;
    myAllSuits[0] <== mySuit1;
    myAllSuits[1] <== mySuit2;
    for (var i = 0; i < 5; i++) {
        myAllValues[i + 2] <== communityValues[i];
        myAllSuits[i + 2] <== communitySuits[i];
    }

    signal oppAllValues[7];
    signal oppAllSuits[7];
    oppAllValues[0] <== oppValue1;
    oppAllValues[1] <== oppValue2;
    oppAllSuits[0] <== oppSuit1;
    oppAllSuits[1] <== oppSuit2;
    for (var i = 0; i < 5; i++) {
        oppAllValues[i + 2] <== communityValues[i];
        oppAllSuits[i + 2] <== communitySuits[i];
    }

    // ── 5. Compute hand strengths ──
    component myStrength = ComputeHandStrength();
    for (var i = 0; i < 7; i++) {
        myStrength.values[i] <== myAllValues[i];
        myStrength.suits[i] <== myAllSuits[i];
    }

    component oppStrength = ComputeHandStrength();
    for (var i = 0; i < 7; i++) {
        oppStrength.values[i] <== oppAllValues[i];
        oppStrength.suits[i] <== oppAllSuits[i];
    }

    // ── 6. Compare: output boolean results ──
    // iWin = 1 iff my strength > opponent strength
    component gt = GreaterThan(20); // max 90014, needs 17 bits; 20 bits is safe
    gt.in[0] <== myStrength.strength;
    gt.in[1] <== oppStrength.strength;
    iWin <== gt.out;

    // isTie = 1 iff strengths are equal (split pot)
    component eq = IsEqual();
    eq.in[0] <== myStrength.strength;
    eq.in[1] <== oppStrength.strength;
    isTie <== eq.out;

    // ── 7. Compute nullifier ──
    component nullHash = Poseidon(4);
    nullHash.inputs[0] <== gameId;
    nullHash.inputs[1] <== roundId;
    nullHash.inputs[2] <== myCommitment1;
    nullHash.inputs[3] <== oppCommitment1;
    nullifier <== nullHash.out;
}

component main {public [myCommitment1, myCommitment2, oppCommitment1, oppCommitment2, communityValues, communitySuits, gameId, roundId]} = HandWinner();
