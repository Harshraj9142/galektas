#!/usr/bin/env python3
import json

with open('/Users/harsh/Desktop/new-project/galektas/build/zk_shuffle/vkey.json') as f:
    vk = json.load(f)

def be32_arr(s):
    n = int(s)
    b = list(n.to_bytes(32, 'big'))
    return '[' + ','.join(str(x) for x in b) + ']'

def g1_lines(pt):
    return f'    {be32_arr(pt[0])},\n    {be32_arr(pt[1])}'

def g2_lines(pt):
    # snarkjs: [[x0,x1],[y0,y1]] where x0=c0(real), x1=c1(imag)
    # Soroban G2: Xc1||Xc0 || Yc1||Yc0
    x0, x1 = be32_arr(pt[0][0]), be32_arr(pt[0][1])
    y0, y1 = be32_arr(pt[1][0]), be32_arr(pt[1][1])
    return f'    {x1},\n    {x0},\n    {y1},\n    {y0}'

ic_entries = []
for pt in vk['IC']:
    x = be32_arr(pt[0])
    y = be32_arr(pt[1])
    ic_entries.append(f'    [{x},{y}]')
ic_str = ',\n'.join(ic_entries)

alpha = g1_lines(vk['vk_alpha_1'])
beta  = g2_lines(vk['vk_beta_2'])
gamma = g2_lines(vk['vk_gamma_2'])
delta = g2_lines(vk['vk_delta_2'])

rust = r"""#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine, Fr},
    vec, Bytes, BytesN, Env,
};

/// Dedicated on-chain Groth16/BN254 verifier for the zk_shuffle circuit.
///
/// zk_shuffle: 104 public inputs (inputDeck[52] + outputDeck[52]), IC length = 105.
/// Deployed as a separate contract so its large IC array doesn't bloat the poker contract.
///
/// Proof+signals wire format (3584 bytes from zk.js serializeProofWithSignals):
///   [0..63]    pi_a  G1: X_be32 || Y_be32
///   [64..191]  pi_b  G2: Xc0_be32 || Xc1_be32 || Yc0_be32 || Yc1_be32  (snarkjs order)
///   [192..255] pi_c  G1: X_be32 || Y_be32
///   [256..]    104 × 32-byte big-endian public signals

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierError {
    InvalidProofLength  = 1,
    IdentityPointInPiA  = 2,
    InvalidPublicSignals = 3,
}

// ── Verification key (from build/zk_shuffle/vkey.json, curve: bn128) ──────

const ALPHA: [[u8; 32]; 2] = [
""" + alpha + r"""
];

const BETA: [[u8; 32]; 4] = [
""" + beta + r"""
];

const GAMMA: [[u8; 32]; 4] = [
""" + gamma + r"""
];

const DELTA: [[u8; 32]; 4] = [
""" + delta + r"""
];

const IC_LEN: usize = 105;
const IC: [[[u8; 32]; 2]; IC_LEN] = [
""" + ic_str + r"""
];

// ── Helpers ───────────────────────────────────────────────────────────────

fn g1(env: &Env, xy: [[u8; 32]; 2]) -> Bn254G1Affine {
    let mut buf = [0u8; 64];
    buf[0..32].copy_from_slice(&xy[0]);
    buf[32..64].copy_from_slice(&xy[1]);
    Bn254G1Affine::from_bytes(BytesN::from_array(env, &buf))
}

/// Soroban BN254 G2 expects: Xc1||Xc0 || Yc1||Yc0 (128 bytes).
/// Our BETA/GAMMA/DELTA constants are already stored in that order.
fn g2(env: &Env, c: [[u8; 32]; 4]) -> Bn254G2Affine {
    let mut buf = [0u8; 128];
    buf[0..32].copy_from_slice(&c[0]);   // Xc1
    buf[32..64].copy_from_slice(&c[1]);  // Xc0
    buf[64..96].copy_from_slice(&c[2]);  // Yc1
    buf[96..128].copy_from_slice(&c[3]); // Yc0
    Bn254G2Affine::from_bytes(BytesN::from_array(env, &buf))
}

#[contract]
pub struct ShuffleVerifier;

#[contractimpl]
impl ShuffleVerifier {
    /// Verify a zk_shuffle Groth16 proof fully on-chain via BN254 pairing.
    ///
    /// Returns true if valid, false if pairing fails, Err if input is malformed.
    pub fn verify_shuffle(
        env: Env,
        proof_and_signals: Bytes,
    ) -> Result<bool, VerifierError> {
        // 256 proof bytes + 104*32 public signal bytes
        if proof_and_signals.len() < 256 + 104 * 32 {
            return Err(VerifierError::InvalidProofLength);
        }

        // ── pi_a ─────────────────────────────────────────────────────────
        let mut pa = [0u8; 64];
        for i in 0..64u32 { pa[i as usize] = proof_and_signals.get(i).unwrap_or(0); }
        if pa == [0u8; 64] { return Err(VerifierError::IdentityPointInPiA); }
        let pi_a = Bn254G1Affine::from_bytes(BytesN::from_array(&env, &pa));

        // ── pi_b — swap from snarkjs (x0,x1) to Soroban (xc1,xc0) order ─
        // snarkjs serializeG2: bytes 64..95=x0(c0), 96..127=x1(c1), 128..159=y0, 160..191=y1
        let mut x0=[0u8;32]; let mut x1=[0u8;32]; let mut y0=[0u8;32]; let mut y1=[0u8;32];
        for i in 0..32u32 {
            x0[i as usize] = proof_and_signals.get(64+i).unwrap_or(0);
            x1[i as usize] = proof_and_signals.get(96+i).unwrap_or(0);
            y0[i as usize] = proof_and_signals.get(128+i).unwrap_or(0);
            y1[i as usize] = proof_and_signals.get(160+i).unwrap_or(0);
        }
        let mut pb = [0u8; 128];
        pb[0..32].copy_from_slice(&x1);  pb[32..64].copy_from_slice(&x0);   // Xc1||Xc0
        pb[64..96].copy_from_slice(&y1); pb[96..128].copy_from_slice(&y0);  // Yc1||Yc0
        let pi_b = Bn254G2Affine::from_bytes(BytesN::from_array(&env, &pb));

        // ── pi_c ─────────────────────────────────────────────────────────
        let mut pc = [0u8; 64];
        for i in 0..64u32 { pc[i as usize] = proof_and_signals.get(192+i).unwrap_or(0); }
        let pi_c = Bn254G1Affine::from_bytes(BytesN::from_array(&env, &pc));

        // ── vk_x = IC[0] + sum(signals[i] * IC[i+1]) ────────────────────
        let bn = env.crypto().bn254();
        let mut vk_x = g1(&env, IC[0]);
        for i in 0..104usize {
            let offset = (256 + i * 32) as u32;
            let mut sig = [0u8; 32];
            for j in 0..32u32 { sig[j as usize] = proof_and_signals.get(offset+j).unwrap_or(0); }
            let scalar = Fr::from_bytes(BytesN::from_array(&env, &sig));
            let term = bn.g1_mul(&g1(&env, IC[i+1]), &scalar);
            vk_x = bn.g1_add(&vk_x, &term);
        }

        // ── Pairing check ─────────────────────────────────────────────────
        // e(-pi_a, pi_b) * e(alpha, beta) * e(vk_x, gamma) * e(pi_c, delta) == 1
        let neg_a = -pi_a;
        let vp1 = vec![&env, neg_a,       g1(&env, ALPHA), vk_x, pi_c];
        let vp2 = vec![&env, pi_b, g2(&env, BETA),  g2(&env, GAMMA), g2(&env, DELTA)];

        Ok(bn.pairing_check(vp1, vp2))
    }
}
"""

out_path = '/Users/harsh/Desktop/new-project/galektas/contracts/shuffle_verifier/src/lib.rs'
with open(out_path, 'w') as f:
    f.write(rust)
print(f"Written {len(rust)} bytes, {rust.count(chr(10))} lines to {out_path}")
