# ZK Texas Hold'em on Stellar

> 2-player heads-up Texas Hold'em poker with zero-knowledge proofs on Stellar's Soroban, integrated with Stellar Game Studio.

## What This Is

A trustless poker game where:
- **Cards are committed** via Poseidon hashes — you can't see your opponent's cards
- **Deck shuffling is verifiable** — 2-round mental poker protocol (P1 shuffles → P2 shuffles the result)
- **Showdown reveals are provable** — prove your hole cards match your original commitments
- **Hand comparison is private** — prove your hand rank without revealing cards until showdown
- **Bets are provably solvent** — prove you can cover a bet without revealing your stack
- **Everything verified on-chain** — Groth16 proofs verified via Stellar's BN254 support
- **Anti-stall protection** — opponent can claim pot after 30min of inactivity
- **Side pots handled** — all-in scenarios with proper pot splitting
- **Disconnect recovery** — contract is source of truth, players can reconnect anytime

## Architecture

```
Frontend (Next.js)          → snarkjs WASM (proof generation in browser)
        ↓                     3-10 sec with loading indicator
Soroban Smart Contracts     → Groth16 Verifier (on-chain BN254 verification)
        ↓                     Input validation against contract state
Stellar Game Hub            → start_game / end_game lifecycle
        ↓
Circom Circuits (5)         → commitment, reveal, shuffle, hand compare, range proof
```

## ZK Features

| Feature | Circuit | Description |
|---------|---------|-------------|
| Card Commitment | `card_commitment.circom` | Poseidon hash of card+salt with Merkle inclusion + nullifier |
| Card Reveal | `card_reveal.circom` | Proves revealed cards match original commitments (showdown) |
| ZK Shuffle | `zk_shuffle.circom` | Mental poker: valid permutation proof (P1→P2 sequenced) |
| Hand Compare | `hand_compare.circom` | Prove hand rank from 2 hole + 5 community cards |
| Range Proof | `range_proof.circom` | Prove balance ≥ bet without revealing balance |

### Security Features
- **Nullifier system** — `Poseidon(gameId, roundId, secrets)` prevents replaying proofs
- **Input validation** — verifier cross-checks public inputs against contract state
- **Trusted setup** — uses Hermez perpetual Powers of Tau (community-trusted ceremony)

## Quick Start

### Prerequisites
- Node.js 18+, Rust + Soroban CLI, Circom compiler

### Setup
```bash
# Install circuit dependencies
npm install

# Compile all circuits (5 circuits)
npm run compile:all

# Download Hermez Powers of Tau + run circuit-specific setup
npm run setup:all

# Build Soroban contracts
cd contracts/poker && cargo build --release --target wasm32-unknown-unknown

# Run frontend
cd web && npm install && npm run dev
```

## Game Flow

```
1. Create Game     → creator sets buy-in, blinds
2. Share Session ID → opponent enters ID to join
3. Shuffle (P1→P2) → mental poker protocol with ZK proofs
4. Commit Cards    → each player commits hole cards with nullifiers
5. Betting Rounds  → PreFlop → Flop → Turn → River (with side pot support)
6. Showdown        → reveal proofs verify cards match commitments
7. Resolution      → winner determined on-chain, pot distributed
```

## Project Structure

```
├── circuits/                    # Circom ZK circuits (5 total)
│   ├── card_commitment.circom   # Hole card ownership + nullifier
│   ├── card_reveal.circom       # Showdown reveal proof + nullifier
│   ├── zk_shuffle.circom        # Mental poker shuffle
│   ├── hand_compare.circom      # Hand ranking
│   ├── range_proof.circom       # Bet solvency
│   └── utils/poseidon_utils.circom
├── contracts/poker/             # Soroban smart contracts
│   └── src/
│       ├── lib.rs               # Contract: lifecycle, betting, timeout, spectator
│       ├── game.rs              # Engine: timeout, side pots, nullifiers
│       ├── verifier.rs          # Groth16 + input validation
│       ├── types.rs             # Phase, GameState, ShowdownData
│       └── hub.rs               # Game Studio integration
├── web/src/                     # Frontend
│   ├── components/
│   │   ├── community-cards.jsx  # Flop/Turn/River animations
│   │   ├── hole-cards.jsx       # Private cards
│   │   ├── betting-panel.jsx    # Betting UI + proof loading
│   │   └── game-lobby.jsx       # Create/Join via session ID
│   └── lib/
│       ├── stellar.js           # Stellar SDK wrapper
│       ├── zk.js                # snarkjs proof generation (5 circuits)
│       └── game-logic.js        # Hand evaluation, commitments
└── game-3card-poker/            # Old repo (UI assets source)
```

## Contract Features

| Feature | Status |
|---------|--------|
| Timeout / anti-stall | ✅ Ledger-based, opponent claims after ~30min |
| Side pots | ✅ All-in handling with proper pot splitting |
| Disconnect recovery | ✅ Contract is source of truth |
| Shuffle sequencing | ✅ Explicit P1→P2 with intermediate deck storage |
| Nullifier system | ✅ Prevents proof replay across games/rounds |
| Input validation | ✅ Public inputs cross-checked against state |
| Spectator mode | ✅ `get_spectator_view()` — public state only |
| On-chain events | ✅ Full history for every action |

## Tech Stack

- **ZK Circuits**: Circom + Groth16 (BN254)
- **Trusted Setup**: Hermez perpetual Powers of Tau
- **Smart Contracts**: Soroban (Rust)
- **Frontend**: Next.js + React
- **Client Proving**: snarkjs WASM
- **Wallet**: Freighter
- **On-chain Verification**: Stellar Protocol 25 native BN254 host functions

## License

MIT
