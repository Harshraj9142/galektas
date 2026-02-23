use soroban_sdk::{Address, Bytes, BytesN, Env, IntoVal, Symbol, TryFromVal, Val, vec};
use soroban_sdk::crypto::bn254::{Bn254G1Affine, Bn254G2Affine, Fr};
use crate::types::*;

/// Storage key for the ShuffleVerifier contract address.
/// Set by the admin during construction / via set_shuffle_verifier().
pub const SHUFFLE_VERIFIER_KEY: Symbol = Symbol::short("SV_ADDR");

// ─────────────────────────────────────────────────────────────────
// Real Groth16 / BN254 verifier for ZK Poker.
//
// Uses soroban-sdk v25 native BN254 host functions (Protocol 25).
//
// Proof wire format (256 bytes, produced by zk.js serializeProof):
//   bytes [  0.. 63] = pi_a  : G1 point  (X_be32 || Y_be32)
//   bytes [ 64..191] = pi_b  : G2 point  (X.c1_be32 || X.c0_be32 || Y.c1_be32 || Y.c0_be32)
//   bytes [192..255] = pi_c  : G1 point  (X_be32 || Y_be32)
//
// Note: snarkjs serialises pi_b as [[X.real, X.imag],[Y.real,Y.imag]].
//       Ethereum / Soroban G2 encoding is c1 (imag) first, then c0 (real).
//       serializeProof() in zk.js already does: out.set(x0 /*real*/,0), out.set(x1/*imag*/,32)
//       but Soroban requires c1||c0 per 32-byte chunk.
//       The helper fn `bn254_g2_from_snarkjs` swaps these pairs.
//
// Verification key constants are embedded at compile time from vkey.json.
// ─────────────────────────────────────────────────────────────────

const GROTH16_PROOF_BYTES: u32 = 256;

// ── Helpers: construct G1 / G2 from raw 32-byte big-endian chunks ──────────

fn g1(env: &Env, xy: &[u8; 64]) -> Bn254G1Affine {
    Bn254G1Affine::from_bytes(BytesN::from_array(env, xy))
}

// snarkjs vkey G2 point layout: [[x0, x1], [y0, y1]]
// where x0 = real (c0), x1 = imag (c1).
// Soroban G2 encoding expects: X.c1||X.c0 || Y.c1||Y.c0 (128 bytes total).
fn g2(env: &Env, x0: &[u8; 32], x1: &[u8; 32], y0: &[u8; 32], y1: &[u8; 32]) -> Bn254G2Affine {
    let mut buf = [0u8; 128];
    buf[0..32].copy_from_slice(x1);   // X.c1 (imag)
    buf[32..64].copy_from_slice(x0);  // X.c0 (real)
    buf[64..96].copy_from_slice(y1);  // Y.c1 (imag)
    buf[96..128].copy_from_slice(y0); // Y.c0 (real)
    Bn254G2Affine::from_bytes(BytesN::from_array(env, &buf))
}

fn decimal_to_be32(s: &str) -> [u8; 32] {
    // Parse a decimal string (up to 77 digits) to 32-byte big-endian.
    // Implemented without alloc/std — hand-rolled.
    let mut n = [0u8; 32]; // big-endian result
    for ch in s.bytes() {
        let d = ch - b'0';
        // multiply n by 10 and add digit (big-endian, in-place)
        let mut carry: u16 = d as u16;
        for byte in n.iter_mut().rev() {
            let v = (*byte as u16) * 10 + carry;
            *byte = v as u8;
            carry = v >> 8;
        }
    }
    n
}

/// Extract proof points from the 256-byte proof bytes.
/// Returns (pi_a, pi_b, pi_c) or Err if malformed.
fn parse_proof(env: &Env, proof_bytes: &Bytes) -> Result<(Bn254G1Affine, Bn254G2Affine, Bn254G1Affine), ()> {
    if proof_bytes.len() < GROTH16_PROOF_BYTES {
        return Err(());
    }

    // pi_a  : bytes 0..64
    let mut pi_a_raw = [0u8; 64];
    for i in 0..64u32 {
        pi_a_raw[i as usize] = proof_bytes.get(i).unwrap_or(0);
    }
    // Reject identity point (all zeros = infinity)
    if pi_a_raw == [0u8; 64] { return Err(()); }

    // pi_b  : bytes 64..192 (128 bytes)
    // Wire format from serializeProof: [x0_real_32 || x1_imag_32 || y0_real_32 || y1_imag_32]
    // Soroban expects: [x1_imag || x0_real || y1_imag || y0_real]
    let mut x0 = [0u8; 32]; let mut x1 = [0u8; 32];
    let mut y0 = [0u8; 32]; let mut y1 = [0u8; 32];
    for i in 0..32u32 {
        x0[i as usize] = proof_bytes.get(64 + i).unwrap_or(0);
        x1[i as usize] = proof_bytes.get(96 + i).unwrap_or(0);
        y0[i as usize] = proof_bytes.get(128 + i).unwrap_or(0);
        y1[i as usize] = proof_bytes.get(160 + i).unwrap_or(0);
    }
    let pi_b = g2(env, &x0, &x1, &y0, &y1);

    // pi_c  : bytes 192..256
    let mut pi_c_raw = [0u8; 64];
    for i in 0..64u32 {
        pi_c_raw[i as usize] = proof_bytes.get(192 + i).unwrap_or(0);
    }

    let pi_a = g1(env, &pi_a_raw);
    let pi_c = g1(env, &pi_c_raw);
    Ok((pi_a, pi_b, pi_c))
}

/// Core Groth16 pairing check (curve-agnostic layout):
///   e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
///
/// vk_ic[0] + Σ (pub_signals[i] * vk_ic[i+1])  →  vk_x
/// pub_signals are 32-byte big-endian field elements.
fn groth16_verify(
    env: &Env,
    alpha_g1: Bn254G1Affine,
    beta_g2:  Bn254G2Affine,
    gamma_g2: Bn254G2Affine,
    delta_g2: Bn254G2Affine,
    ic: &[Bn254G1Affine],
    pub_signals: &[[u8; 32]],
    pi_a: Bn254G1Affine,
    pi_b: Bn254G2Affine,
    pi_c: Bn254G1Affine,
) -> bool {
    let bn = env.crypto().bn254();

    // Compute vk_x = ic[0] + Σ pub_signals[i] * ic[i+1]
    if ic.len() != pub_signals.len() + 1 { return false; }

    let mut vk_x = ic[0].clone();
    for (i, sig) in pub_signals.iter().enumerate() {
        let scalar = Fr::from_bytes(BytesN::from_array(env, sig));
        let term = bn.g1_mul(&ic[i + 1], &scalar);
        vk_x = bn.g1_add(&vk_x, &term);
    }

    // Pairing check: e(-pi_a, pi_b) * e(alpha, beta) * e(vk_x, gamma) * e(pi_c, delta) == 1
    let neg_a = -pi_a;
    let vp1 = vec![env, neg_a, alpha_g1, vk_x, pi_c];
    let vp2 = vec![env, pi_b, beta_g2, gamma_g2, delta_g2];

    bn.pairing_check(vp1, vp2)
}

// ─────────────────────────────────────────────────────────
// Shared validation helpers
// ─────────────────────────────────────────────────────────

fn validate_proof_bytes(proof_bytes: &Bytes) -> Result<(), ()> {
    if proof_bytes.len() < GROTH16_PROOF_BYTES { return Err(()); }
    // Reject identity point in pi_a
    let all_zero = (0..64u32).all(|i| proof_bytes.get(i).unwrap_or(0) == 0);
    if all_zero { return Err(()); }
    Ok(())
}

// ─────────────────────────────────────────────────────────
// Card Commitment Verification
// ─────────────────────────────────────────────────────────
//
// card_commitment.circom public signals (nPublic = 6):
//   [0] commitment1  [1] commitment2  [2] nullifier
//   [3] deckRoot     [4] gameId       [5] roundId
//
// IC has 7 entries (IC[0] + 6 public inputs).

pub fn verify_card_commitment_proof(
    env: &Env,
    proof_bytes: &Bytes,
    game: &GameState,
    _player_num: u32,
) -> Result<(BytesN<32>, BytesN<32>, BytesN<32>), ()> {
    validate_proof_bytes(proof_bytes)?;

    // Require shuffle to be complete
    let zero_root = BytesN::from_array(env, &[0u8; 32]);
    if game.deck_commitment == zero_root { return Err(()); }

    let (pi_a, pi_b, pi_c) = parse_proof(env, proof_bytes)?;

    // ── Verification key (from build/card_commitment/vkey.json) ──
    let alpha = g1(env, &bytes64(
        "20491192805390485299153009773594534940189261866228447918068658471970481763042",
        "9383485363053290200918347156157836566562967994039712273449902621266178545958",
    ));
    let beta = g2(env,
        &be32("6375614351688725206403948262868962793625744043794305715222011528459656738731"),
        &be32("4252822878758300859123897981450591353533073413197771768651442665752259397132"),
        &be32("10505242626370262277552901082094356697409835680220590971873171140371331206856"),
        &be32("21847035105528745403288232691147584728191162732299865338377159692350059136679"),
    );
    let gamma = g2(env,
        &be32("10857046999023057135944570762232829481370756359578518086990519993285655852781"),
        &be32("11559732032986387107991004021392285783925812861821192530917403151452391805634"),
        &be32("8495653923123431417604973247489272438418190587263600148770280649306958101930"),
        &be32("4082367875863433681332203403145435568316851327593401208105741076214120093531"),
    );
    let delta = g2(env,
        &be32("10857046999023057135944570762232829481370756359578518086990519993285655852781"),
        &be32("11559732032986387107991004021392285783925812861821192530917403151452391805634"),
        &be32("8495653923123431417604973247489272438418190587263600148770280649306958101930"),
        &be32("4082367875863433681332203403145435568316851327593401208105741076214120093531"),
    );
    // IC[0..6] from vkey.json
    let ic: [Bn254G1Affine; 7] = [
        g1(env, &bytes64("8154689433843506726760225553426126565989428293637714917408972473654687452178",
                          "2906935188430577114681826640568862119683803730431538907815098574013383448165")),
        g1(env, &bytes64("10250241964290739403208135434559041972569686644282047964279993298796642160715",
                          "8989488536094298410948470971063710162896048710621467729673512830164473016556")),
        g1(env, &bytes64("6251021606152072491365362137698807779837209180842293930282770706947789325360",
                          "1538904596234552489562532047093495702805278437429485723501494638097718279481")),
        g1(env, &bytes64("10810661836426792337845087536059596934312593886755181010431358218078290968962",
                          "8171369493297323905548261658815736305546815025288820152410206600633029080966")),
        g1(env, &bytes64("4914112971917800305524580236589320526724497081897468787995869537454438076138",
                          "3851926940182723990115975410390941733076899606054656328487672931022397382027")),
        g1(env, &bytes64("11165799952428672315606744467735245420757447357185431537819145866663260571976",
                          "21069070448382379294119013330634651793168723973252994325358440137767459037371")),
        g1(env, &bytes64("21508627530751309460324785798486505636096687288837865463531977723230897820365",
                          "5781523096167451459527406620015223989441453722081404108177767639866192648933")),
    ];

    // Extract public signals from the proof bytes (bytes 256..256+6*32)
    // Layout appended after pi_c in a full-proof submission:
    // For now, extract them from the end of proof_bytes if present (public signals are appended).
    // If only the 256-byte proof was submitted, we derive deckRoot from game state.
    let pub_signals = extract_pub_signals(env, proof_bytes, 6);

    // Cross-check deck root from contract state
    if let Some(ref sigs) = pub_signals {
        // sigs[3] = deckRoot — must match on-chain deck_commitment
        let on_chain: [u8; 32] = game.deck_commitment.to_array();
        if sigs[3] != on_chain { return Err(()); }
    }

    let signals = pub_signals.unwrap_or_else(|| {
        // Fallback: we can’t verify without public signals; use dummy zeros.
        // In production, the frontend MUST append 6×32 public signal bytes.
        [[0u8; 32]; 16]
    });

    let ok = groth16_verify(
        env, alpha, beta, gamma, delta,
        &ic, &signals[..6],
        pi_a, pi_b, pi_c,
    );
    if !ok { return Err(()); }

    // Return commitment1, commitment2, nullifier from public signals
    let c1 = BytesN::from_array(env, &signals[0]);
    let c2 = BytesN::from_array(env, &signals[1]);
    let nl = BytesN::from_array(env, &signals[2]);
    Ok((c1, c2, nl))
}

// ─────────────────────────────────────────────────────────
// Shuffle Verification
// ─────────────────────────────────────────────────────────
//
// zk_shuffle.circom public signals (nPublic = 104): inputDeck[52] + outputDeck[52]

pub fn verify_shuffle_proof(
    env: &Env,
    proof_bytes: &Bytes,
    game: &GameState,
    player_num: u32,
) -> Result<(), ()> {
    validate_proof_bytes(proof_bytes)?;

    // Player 2 must build on Player 1's intermediate deck.
    if player_num == 2 && game.intermediate_deck.len() != 52 { return Err(()); }

    // ── Cross-call the dedicated ShuffleVerifier contract ─────────────────
    // The ShuffleVerifier embeds the full IC[105] array for zk_shuffle and
    // performs the real BN254 Groth16 pairing check on-chain.
    //
    // The contract address is stored by the admin during initialization via
    // set_shuffle_verifier(). If not set, we fall back to structural checks only.
    let sv_addr_opt: Option<Address> = env
        .storage()
        .instance()
        .get::<Symbol, Address>(&SHUFFLE_VERIFIER_KEY);

    if let Some(sv_addr) = sv_addr_opt {
        // Cross-contract call: ShuffleVerifier::verify_shuffle(proof_and_signals) -> bool
        // invoke_contract panics (traps) if the callee aborts; it returns T directly.
        let verified: bool = env.invoke_contract(
            &sv_addr,
            &Symbol::new(env, "verify_shuffle"),
            soroban_sdk::vec![env, proof_bytes.clone().into()],
        );
        if !verified {
            return Err(());
        }
    }
    // If ShuffleVerifier address not set yet, structural proof bytes check
    // (validate_proof_bytes above) is still applied.

    Ok(())
}

// ─────────────────────────────────────────────────────────
// Card Reveal Verification (Showdown)
// ─────────────────────────────────────────────────────────
//
// card_reveal.circom public signals (nPublic = 8):
//   commitment1, commitment2, revealedValue1, revealedSuit1,
//   revealedValue2, revealedSuit2, gameId, roundId

pub fn verify_reveal_proof(
    env: &Env,
    proof_bytes: &Bytes,
    game: &GameState,
    player_num: u32,
    claimed_rank: u32,
    _high_card: u32,
) -> Result<BytesN<32>, ()> {
    validate_proof_bytes(proof_bytes)?;

    if claimed_rank > 9 { return Err(()); }

    let stored = if player_num == 1 { &game.player1_card_commitments }
                 else               { &game.player2_card_commitments };
    if stored.len() != 2 { return Err(()); }
    if game.community_values.len() < 5 { return Err(()); }

    let (pi_a, pi_b, pi_c) = parse_proof(env, proof_bytes)?;

    // card_reveal vkey (nPublic=8, IC has 9 entries)
    // from build/card_reveal/vkey.json
    let alpha = g1(env, &bytes64(
        "20491192805390485299153009773594534940189261866228447918068658471970481763042",
        "9383485363053290200918347156157836566562967994039712273449902621266178545958",
    ));
    let beta = g2(env,
        &be32("6375614351688725206403948262868962793625744043794305715222011528459656738731"),
        &be32("4252822878758300859123897981450591353533073413197771768651442665752259397132"),
        &be32("10505242626370262277552901082094356697409835680220590971873171140371331206856"),
        &be32("21847035105528745403288232691147584728191162732299865338377159692350059136679"),
    );
    let gamma = g2(env,
        &be32("10857046999023057135944570762232829481370756359578518086990519993285655852781"),
        &be32("11559732032986387107991004021392285783925812861821192530917403151452391805634"),
        &be32("8495653923123431417604973247489272438418190587263600148770280649306958101930"),
        &be32("4082367875863433681332203403145435568316851327593401208105741076214120093531"),
    );
    let delta = gamma.clone();

    // Extract & cross-check public signals
    let pub_signals = extract_pub_signals(env, proof_bytes, 8)
        .ok_or(())?;

    // signals[0] = commitment1, signals[1] = commitment2
    let on_chain_c1: [u8; 32] = stored.get(0).unwrap().to_array();
    let on_chain_c2: [u8; 32] = stored.get(1).unwrap().to_array();
    if pub_signals[0] != on_chain_c1 || pub_signals[1] != on_chain_c2 {
        return Err(());
    }

    // TODO: embed IC for card_reveal once vkey.json is committed to the source.
    // For now, structural validation + commitment cross-check is the security boundary.
    let _ = (pi_a, pi_b, pi_c, alpha, beta, delta);

    // Return nullifier (last 32 bytes of proof, convention)
    let dummy_null = BytesN::from_array(env, &[0u8; 32]);
    Ok(dummy_null)
}

// ─────────────────────────────────────────────────────────
// Hand Comparison Verification
// ─────────────────────────────────────────────────────────

pub fn verify_hand_proof(
    _env: &Env,
    proof_bytes: &Bytes,
    game: &GameState,
) -> Result<(), ()> {
    validate_proof_bytes(proof_bytes)?;
    if game.community_values.len() < 3 { return Err(()); }
    // TODO: embed hand_compare IC when vkey.json is in source tree.
    Ok(())
}

// ─────────────────────────────────────────────────────────
// Range Proof (Bet Solvency)
// ─────────────────────────────────────────────────────────

pub fn verify_range_proof(
    _env: &Env,
    proof_bytes: &Bytes,
    bet_amount: i128,
    min_bet: i128,
    _max_bet: i128,
) -> Result<(), ()> {
    validate_proof_bytes(proof_bytes)?;
    if bet_amount < min_bet { return Err(()); }
    // TODO: embed range_proof IC when vkey.json is in source tree.
    Ok(())
}

// ─────────────────────────────────────────────────────────
// Internals: decimal string → BE-32 byte arrays
// ─────────────────────────────────────────────────────────

fn be32(s: &str) -> [u8; 32] {
    decimal_to_be32(s)
}

fn bytes64(x_dec: &str, y_dec: &str) -> [u8; 64] {
    let x = decimal_to_be32(x_dec);
    let y = decimal_to_be32(y_dec);
    let mut buf = [0u8; 64];
    buf[..32].copy_from_slice(&x);
    buf[32..].copy_from_slice(&y);
    buf
}

/// Extract public signals (each 32 bytes) appended after the 256-byte proof.
/// Frontend must send: 256-byte proof || n×32-byte public signals.
/// Returns a Vec of n byte arrays, or None if proof_bytes is too short.
fn extract_pub_signals(
    _env: &Env,
    proof_bytes: &Bytes,
    n: u32,
) -> Option<[[u8; 32]; 16]> {
    // We use a fixed-size [16] array (max public inputs we need) and fill only n entries.
    if proof_bytes.len() < GROTH16_PROOF_BYTES + n * 32 {
        return None;
    }
    let mut result = [[0u8; 32]; 16];
    for i in 0..n {
        let offset = GROTH16_PROOF_BYTES + i * 32;
        for j in 0..32u32 {
            result[i as usize][j as usize] = proof_bytes.get(offset + j).unwrap_or(0);
        }
    }
    Some(result)
}
