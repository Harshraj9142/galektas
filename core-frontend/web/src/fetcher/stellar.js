/**
 * Stellar/Soroban fetcher — replaces Aleo fetcher
 * Wraps the poker contract calls from lib/stellar.js for use with SWR
 */
import {
    connectWallet,
    getGame,
    getSpectatorView,
    getPot,
} from '@/lib/stellar'

// In-memory wallet state
let walletState = {
    connected: false,
    publicKey: null,
}

export function getWalletState() {
    return { ...walletState }
}

export async function connectStellarWallet() {
    try {
        const result = await connectWallet()
        walletState = {
            connected: true,
            publicKey: result.publicKey,
        }
        return walletState
    } catch (err) {
        console.error('Wallet connection failed:', err)
        throw err
    }
}

export function disconnectWallet() {
    walletState = { connected: false, publicKey: null }
}

/**
 * SWR-compatible fetcher for game state polling
 * Key format: "stellar:game:<sessionId>"
 */
export default async function stellarFetcher(key) {
    if (!key) return null

    if (key === 'walletConnected') {
        return walletState.connected
    }
    if (key === 'walletAccount') {
        return walletState.connected ? { address: walletState.publicKey } : null
    }

    const [prefix, action, ...rest] = key.split(':')

    if (prefix === 'stellar') {
        if (action === 'game' && rest[0]) {
            return await getGame(parseInt(rest[0]))
        }
        if (action === 'spectator' && rest[0]) {
            return await getSpectatorView(parseInt(rest[0]))
        }
        if (action === 'pot' && rest[0]) {
            return await getPot(parseInt(rest[0]))
        }
    }

    return null
}
