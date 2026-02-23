/**
 * Stellar SDK Wrapper for ZK Poker
 *
 * Handles wallet connection, transaction building, and
 * Soroban contract invocation for the poker game.
 *
 * Updated for v2 contract API:
 *   - submit_shuffle_p1 / submit_shuffle_p2 (sequenced shuffle)
 *   - commit_hole_cards with nullifier
 *   - showdown with nullifier
 *   - claim_timeout
 *   - get_spectator_view
 */

import * as StellarSdk from '@stellar/stellar-sdk';

// Freighter API — loaded dynamically to avoid Next.js SSR crashes.
// The @stellar/freighter-api package accesses window at import time,
// which breaks server-side rendering. We import it lazily inside functions.
let _freighterApi = null;
async function getFreighterApi() {
    if (_freighterApi) return _freighterApi;
    if (typeof window === 'undefined') return null;
    try {
        _freighterApi = await import('@stellar/freighter-api');
        return _freighterApi;
    } catch {
        return null;
    }
}

const NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK || 'TESTNET';
const NETWORK_PASSPHRASE = NETWORK === 'MAINNET'
    ? StellarSdk.Networks.PUBLIC
    : StellarSdk.Networks.TESTNET;
const SOROBAN_RPC_URL = process.env.NEXT_PUBLIC_SOROBAN_RPC_URL
    || 'https://soroban-testnet.stellar.org';

// Contract ID — set from env var on load, or override at runtime via setContractId()
let POKER_CONTRACT_ID = process.env.NEXT_PUBLIC_POKER_CONTRACT_ID || '';

const server = new StellarSdk.SorobanRpc.Server(SOROBAN_RPC_URL);


export async function connectWallet() {
    if (typeof window === 'undefined') return null;

    // Load Freighter API dynamically (avoids Next.js SSR crash)
    const freighter = await getFreighterApi();

    // Also try window.freighterApi (CDN / older extension versions)
    const api = freighter || window.freighterApi || null;

    if (!api) {
        throw new Error(
            'Freighter extension not detected. ' +
            'Make sure the Freighter browser extension is installed and enabled for this site.'
        );
    }

    // isConnected() → { isConnected: boolean }
    const connResult = await api.isConnected();
    const connected = typeof connResult === 'object' ? connResult.isConnected : connResult;
    if (!connected) {
        throw new Error(
            'Freighter is installed but not accessible. ' +
            'Try reloading the page, or reinstall the extension.'
        );
    }

    // requestAccess() triggers the Freighter popup to grant site access.
    // Returns the public key (string) if granted, or { error } if denied.
    const accessResult = await api.requestAccess();
    const accessError = typeof accessResult === 'object' ? accessResult.error : null;
    if (accessError) {
        throw new Error(
            'Freighter access denied: ' + accessError + '. ' +
            'Click the Freighter icon → grant access to localhost:3000'
        );
    }

    // getPublicKey() → { publicKey: string } or just the string
    const pkResult = await api.getPublicKey();
    const publicKey = typeof pkResult === 'object'
        ? (pkResult.publicKey || pkResult.address)
        : pkResult;

    if (!publicKey) {
        throw new Error('Could not retrieve public key from Freighter. Make sure an account is selected.');
    }

    return {
        publicKey,
        signTransaction: async (xdr) => {
            const result = await api.signTransaction(xdr, {
                networkPassphrase: NETWORK_PASSPHRASE,
                network: NETWORK.toLowerCase(), // 'testnet' or 'mainnet'
            });
            // signTransaction → { signedTxXdr: string } or { error }
            if (result && result.error) throw new Error('Signing failed: ' + result.error);
            return result.signedTxXdr || result;
        },
    };
}

export function setContractId(contractId) {
    POKER_CONTRACT_ID = contractId;
}

// ─────────────────────────────────────────────
// Transaction Helpers
// ─────────────────────────────────────────────

async function buildContractTx(publicKey, method, args) {
    const account = await server.getAccount(publicKey);
    const contract = new StellarSdk.Contract(POKER_CONTRACT_ID);

    const tx = new StellarSdk.TransactionBuilder(account, {
        fee: '100',
        networkPassphrase: NETWORK_PASSPHRASE,
    })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();

    const simulated = await server.simulateTransaction(tx);

    if (StellarSdk.SorobanRpc.Api.isSimulationError(simulated)) {
        throw new Error(`Simulation failed: ${simulated.error}`);
    }

    return StellarSdk.SorobanRpc.assembleTransaction(tx, simulated).build();
}

async function submitTx(wallet, tx) {
    const signedXdr = await wallet.signTransaction(tx.toXDR());
    const signedTx = StellarSdk.TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);

    const result = await server.sendTransaction(signedTx);
    if (result.status === 'ERROR') throw new Error(`Transaction failed: ${result.errorResult}`);

    // Poll for completion
    let status = result;
    while (status.status === 'PENDING') {
        await new Promise((r) => setTimeout(r, 2000));
        status = await server.getTransaction(result.hash);
    }

    if (status.status === 'FAILED') throw new Error('Transaction failed on-chain');
    return status;
}

// ─────────────────────────────────────────────
// Game Lifecycle (Game Studio pattern: start_game)
// ─────────────────────────────────────────────

/**
 * Start a new heads-up game — matches contract start_game(
 *   session_id, player1, player2, p1_chips, p2_chips, small_blind, big_blind
 * )
 */
export async function startGame(wallet, sessionId, opponentAddress, p1Chips, p2Chips, smallBlind, bigBlind) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(opponentAddress, { type: 'address' }),
        StellarSdk.nativeToScVal(p1Chips, { type: 'i128' }),
        StellarSdk.nativeToScVal(p2Chips, { type: 'i128' }),
        StellarSdk.nativeToScVal(smallBlind, { type: 'i128' }),
        StellarSdk.nativeToScVal(bigBlind, { type: 'i128' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'start_game', args);
    return await submitTx(wallet, tx);
}

// ─────────────────────────────────────────────
// Shuffle (P1 → P2 sequenced)
// ─────────────────────────────────────────────

export async function submitShuffleP1(wallet, sessionId, shuffledDeck, proof) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(shuffledDeck, { type: 'vec' }),
        StellarSdk.nativeToScVal(proof, { type: 'bytes' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'submit_shuffle_p1', args);
    return await submitTx(wallet, tx);
}

export async function submitShuffleP2(wallet, sessionId, shuffledDeck, deckRoot, proof) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(shuffledDeck, { type: 'vec' }),
        StellarSdk.nativeToScVal(deckRoot, { type: 'bytes' }),
        StellarSdk.nativeToScVal(proof, { type: 'bytes' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'submit_shuffle_p2', args);
    return await submitTx(wallet, tx);
}

// ─────────────────────────────────────────────
// Card Commitment (with nullifier)
// ─────────────────────────────────────────────

export async function commitHoleCards(wallet, sessionId, commitment1, commitment2, nullifier, proof) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(commitment1, { type: 'bytes' }),
        StellarSdk.nativeToScVal(commitment2, { type: 'bytes' }),
        StellarSdk.nativeToScVal(nullifier, { type: 'bytes' }),
        StellarSdk.nativeToScVal(proof, { type: 'bytes' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'commit_hole_cards', args);
    return await submitTx(wallet, tx);
}

// ─────────────────────────────────────────────
// Betting Actions
// ─────────────────────────────────────────────

export async function placeBet(wallet, sessionId, amount) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(amount, { type: 'i128' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'bet', args);
    return await submitTx(wallet, tx);
}


export async function callBet(wallet, sessionId) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'call', args);
    return await submitTx(wallet, tx);
}

export async function check(wallet, sessionId) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'check', args);
    return await submitTx(wallet, tx);
}

export async function fold(wallet, sessionId) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'fold', args);
    return await submitTx(wallet, tx);
}

// Aliases used by use-game-room.js
export const bet = placeBet;
export const call = callBet;

// ─────────────────────────────────────────────
// Community Card Reveal
// ─────────────────────────────────────────────

export async function revealCommunityCards(wallet, sessionId, values, suits) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(values, { type: 'vec' }),
        StellarSdk.nativeToScVal(suits, { type: 'vec' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'reveal_community_cards', args);
    return await submitTx(wallet, tx);
}

// ─────────────────────────────────────────────
// Showdown (with nullifier)
// ─────────────────────────────────────────────

export async function submitShowdown(wallet, sessionId, claimedRank, highCard, nullifier, proof) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
        StellarSdk.nativeToScVal(claimedRank, { type: 'u32' }),
        StellarSdk.nativeToScVal(highCard, { type: 'u32' }),
        StellarSdk.nativeToScVal(nullifier, { type: 'bytes' }),
        StellarSdk.nativeToScVal(proof, { type: 'bytes' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'showdown', args);
    return await submitTx(wallet, tx);
}

// ─────────────────────────────────────────────
// Timeout
// ─────────────────────────────────────────────

export async function claimTimeout(wallet, sessionId) {
    const args = [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
        StellarSdk.nativeToScVal(wallet.publicKey, { type: 'address' }),
    ];
    const tx = await buildContractTx(wallet.publicKey, 'claim_timeout', args);
    return await submitTx(wallet, tx);
}

export async function checkTimeout(sessionId) {
    return await queryContract('check_timeout', [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
    ]);
}

// ─────────────────────────────────────────────
// View Functions (read-only, no wallet needed)
// ─────────────────────────────────────────────

async function queryContract(method, args) {
    const contract = new StellarSdk.Contract(POKER_CONTRACT_ID);
    const account = await server.getAccount(
        'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
    );

    const tx = new StellarSdk.TransactionBuilder(account, {
        fee: '100',
        networkPassphrase: NETWORK_PASSPHRASE,
    })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();

    const simulated = await server.simulateTransaction(tx);
    if (StellarSdk.SorobanRpc.Api.isSimulationError(simulated)) {
        throw new Error(`Query failed: ${simulated.error}`);
    }

    return StellarSdk.scValToNative(simulated.result.retval);
}

/** Get full game state (for players, includes all data) */
export async function getGameState(sessionId) {
    return await queryContract('get_game', [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
    ]);
}

// Alias used by fetcher/stellar.js
export const getGame = getGameState;

/** Get spectator-safe view (no private data, just public game state) */
export async function getSpectatorView(sessionId) {
    return await queryContract('get_spectator_view', [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
    ]);
}

/** Get current pot size */
export async function getPot(sessionId) {
    return await queryContract('get_pot', [
        StellarSdk.nativeToScVal(sessionId, { type: 'u32' }),
    ]);
}
