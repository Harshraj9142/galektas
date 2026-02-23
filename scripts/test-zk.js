#!/usr/bin/env node
/**
 * test-zk.js — End-to-end test: generate witness → Groth16 proof → verify
 * Run from repo root: node scripts/test-zk.js
 *
 * Circuits tested (exact signal names from .circom files):
 *   range_proof     → BetProof(balance, salt | betAmount, minBet, maxBet, balanceCommitment)
 *   card_commitment → HoleCardCommitment(card vals/suits/salts + Merkle proofs | deckRoot, gameId, roundId)
 *   card_reveal     → CardReveal(salt1, salt2 | commitment1/2, revealedValue/Suit 1/2, gameId, roundId)
 *   hand_compare    → HandCompare(holeVals/Suits/Salts | community, claimedRank, highCard, commitment1/2)
 *   zk_shuffle      → ShuffleProof(permutation, reSalts | inputDeck, outputDeck)
 */

const snarkjs = require('snarkjs')
const { buildPoseidon } = require('circomlibjs')
const path = require('path')
const fs = require('fs')

const BUILD = path.join(__dirname, '..', 'build')

const green = s => `\x1b[32m${s}\x1b[0m`
const red = s => `\x1b[31m${s}\x1b[0m`
const yellow = s => `\x1b[33m${s}\x1b[0m`
const bold = s => `\x1b[1m${s}\x1b[0m`
const dim = s => `\x1b[2m${s}\x1b[0m`

let F, poseidon

// Convert field element (Uint8Array from circomlibjs) to decimal string
function fieldToStr(fe) {
    return F.toString(fe)
}

// Poseidon hash → decimal string
async function P(...args) {
    const fe = poseidon(args.map(a => BigInt(a.toString())))
    return fieldToStr(fe)
}

// Build a depth-6 Poseidon Merkle tree from leaf strings (decimal)
async function buildMerkle(leaves) {
    const padded = [...leaves.map(l => l.toString())]
    while (padded.length < 64) padded.push('0')

    let level = padded
    const levels = [level]
    while (level.length > 1) {
        const next = []
        for (let i = 0; i < level.length; i += 2) {
            const h = poseidon([BigInt(level[i]), BigInt(level[i + 1])])
            next.push(fieldToStr(h))
        }
        level = next
        levels.push(level)
    }
    return { root: levels[levels.length - 1][0], levels }
}

function getMerkleProof(levels, leafIndex) {
    const pathElements = []
    const pathIndices = []
    let idx = leafIndex
    for (let i = 0; i < levels.length - 1; i++) {
        const isRight = idx % 2
        const siblingIdx = isRight ? idx - 1 : idx + 1
        pathElements.push(levels[i][siblingIdx] ?? '0')
        pathIndices.push(isRight ? '1' : '0')
        idx = Math.floor(idx / 2)
    }
    return { pathElements, pathIndices }
}

async function proveAndVerify(name, witnessInput) {
    const wasmFile = path.join(BUILD, name, `${name}_js`, `${name}.wasm`)
    const zkeyFile = path.join(BUILD, name, `${name}.zkey`)
    const vkeyFile = path.join(BUILD, name, 'vkey.json')
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(witnessInput, wasmFile, zkeyFile)
    const vkey = JSON.parse(fs.readFileSync(vkeyFile, 'utf8'))
    const ok = await snarkjs.groth16.verify(vkey, publicSignals, proof)
    return { ok, publicSignals }
}

const results = []

async function run(label, fn) {
    process.stdout.write(`  ${yellow('●')} ${label} ... `)
    const t0 = Date.now()
    try {
        const { ok, note } = await fn()
        const ms = Date.now() - t0
        if (ok) {
            console.log(green('✓ PASS') + dim(` (${ms}ms)`) + (note ? ' ' + note : ''))
            results.push({ label, ok: true })
        } else {
            console.log(red('✗ FAIL — proof invalid'))
            results.push({ label, ok: false })
        }
    } catch (err) {
        const ms = Date.now() - t0
        console.log(red(`✗ ERROR (${ms}ms): `) + err.message.split('\n')[0])
        results.push({ label, ok: false, err: err.message })
    }
}

; (async () => {
    console.log(bold('\n=== ZK Circuit End-to-End Test ===\n'))

    poseidon = await buildPoseidon()
    F = poseidon.F

    // ── Shared deck setup ────────────────────────────────────────
    const SUITS = [1, 2, 3, 4]
    const VALUES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
    const deck = []
    for (const s of SUITS) for (const v of VALUES) deck.push({ v, s })
    // deck[0] = 2♦, deck[1] = 3♦, …, deck[51] = A♠

    const salts = deck.map((_, i) => (i + 100).toString())
    const commitments = await Promise.all(
        deck.map((c, i) => P(c.v, c.s, salts[i]))
    )

    const { root: deckRoot, levels } = await buildMerkle(commitments)

    const c1Idx = 0 // 2♦
    const c2Idx = 1 // 3♦
    const card1 = deck[c1Idx], card2 = deck[c2Idx]
    const salt1 = salts[c1Idx], salt2 = salts[c2Idx]
    const commit1 = commitments[c1Idx]
    const commit2 = commitments[c2Idx]
    const mp1 = getMerkleProof(levels, c1Idx)
    const mp2 = getMerkleProof(levels, c2Idx)

    // ── 1. range_proof ──────────────────────────────────────────
    await run('range_proof     bet=100  balance=500  limits[10,200]', async () => {
        const balance = 500n, balSalt = 777n, bet = 100n, minBet = 10n, maxBet = 200n
        const balComm = await P(balance, balSalt)
        const { ok } = await proveAndVerify('range_proof', {
            balance: balance.toString(),
            salt: balSalt.toString(),
            betAmount: bet.toString(),
            minBet: minBet.toString(),
            maxBet: maxBet.toString(),
            balanceCommitment: balComm,
        })
        return { ok }
    })

    // ── 2. card_commitment ──────────────────────────────────────
    await run('card_commitment  2♦ + 3♦ in 52-card Merkle tree', async () => {
        const { ok, publicSignals } = await proveAndVerify('card_commitment', {
            card1Value: card1.v.toString(),
            card1Suit: card1.s.toString(),
            card1Salt: salt1,
            card2Value: card2.v.toString(),
            card2Suit: card2.s.toString(),
            card2Salt: salt2,
            card1PathElements: mp1.pathElements,
            card1PathIndices: mp1.pathIndices,
            card2PathElements: mp2.pathElements,
            card2PathIndices: mp2.pathIndices,
            deckRoot,
            gameId: '42',
            roundId: '1',
        })
        return { ok, note: ok ? dim(`commitment1=${publicSignals[0].slice(0, 10)}…`) : '' }
    })

    // ── 3. card_reveal ──────────────────────────────────────────
    await run('card_reveal      reveal 2♦ + 3♦ vs stored commitments', async () => {
        const { ok, publicSignals } = await proveAndVerify('card_reveal', {
            salt1, salt2,
            commitment1: commit1, commitment2: commit2,
            revealedValue1: card1.v.toString(), revealedSuit1: card1.s.toString(),
            revealedValue2: card2.v.toString(), revealedSuit2: card2.s.toString(),
            gameId: '42', roundId: '1',
        })
        return { ok, note: ok ? dim(`nullifier=${publicSignals[0].slice(0, 10)}…`) : '' }
    })

    // ── 4. hand_compare ─────────────────────────────────────────
    // Need a hand that genuinely ranks as claimed. Use a One Pair:
    // Hole: 3♠(3,4) 3♥(3,3) + Community: 2♦(2,1) 5♣(5,2) 7♦(7,1) 8♦(8,1) J♠(11,4)
    // → One pair of 3s (rank 1), highCard = 11 (Jack)
    // No flush (mixed suits), no straight (3,3,2,5,7,8,11 — not consecutive)
    await run('hand_compare     3♠ 3♥ + 2♦5♣7♦8♦J♠ → One Pair (rank 1)', async () => {
        const hv1 = 3, hs1 = 4, hSalt1 = '999'  // 3♠
        const hv2 = 3, hs2 = 3, hSalt2 = '888'  // 3♥
        const hc1 = await P(hv1, hs1, hSalt1)
        const hc2 = await P(hv2, hs2, hSalt2)
        const { ok } = await proveAndVerify('hand_compare', {
            holeValue1: hv1.toString(), holeSuit1: hs1.toString(), holeSalt1: hSalt1,
            holeValue2: hv2.toString(), holeSuit2: hs2.toString(), holeSalt2: hSalt2,
            communityValues: ['2', '5', '7', '8', '11'],
            communitySuits: ['1', '2', '1', '1', '4'],
            claimedRank: '1',   // One pair
            highCard: '11',  // Jack (highest card in sorted 7)
            commitment1: hc1, commitment2: hc2,
        })
        return { ok }
    })

    // ── 5. zk_shuffle ───────────────────────────────────────────
    // Identity permutation: outputDeck[i] = Poseidon(inputDeck[i], reSalt[i])
    await run('zk_shuffle       identity permutation of 52-card deck', async () => {
        const identity = Array.from({ length: 52 }, (_, i) => i.toString())
        const reSalts = Array.from({ length: 52 }, (_, i) => (i + 200).toString())
        const outputDeck = await Promise.all(
            commitments.map((c, i) => P(c, reSalts[i]))
        )
        const { ok } = await proveAndVerify('zk_shuffle', {
            inputDeck: commitments,
            outputDeck,
            permutation: identity,
            reSalts,
        })
        return { ok }
    })

    // ── Summary ────────────────────────────────────────────────
    const passed = results.filter(r => r.ok).length
    const total = results.length
    const allOk = passed === total

    console.log('\n' + bold('─'.repeat(56)))
    const badge = allOk ? green(`${passed}/${total} PASSED ✅`) : red(`${passed}/${total} PASSED`)
    console.log(bold(`Results: ${badge}`))

    if (allOk) {
        console.log(green('\nAll ZK circuits produce valid Groth16 proofs!'))
        console.log(dim('Artifacts are ready in build/ and core-frontend/web/public/circuits/\n'))
    } else {
        results.filter(r => !r.ok).forEach(r => {
            console.log(red(`  ✗ ${r.label}`) + (r.err ? '\n    ' + dim(r.err.split('\n')[0]) : ''))
        })
        process.exit(1)
    }
})()
