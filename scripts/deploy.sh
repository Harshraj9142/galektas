#!/usr/bin/env bash
# deploy.sh — Build, deploy, and initialize the ZK Poker + ShuffleVerifier contracts
#
# Usage: GAME_HUB_ADDRESS=C... [DEPLOYER_KEY=alice] bash scripts/deploy.sh [testnet|mainnet]

set -euo pipefail

NETWORK="${1:-testnet}"
DEPLOYER_KEY="${DEPLOYER_KEY:-alice}"
ADMIN_ADDRESS="${ADMIN_ADDRESS:-}"
GAME_HUB_ADDRESS="${GAME_HUB_ADDRESS:-CB4VZAT2U3UC6XFK3N23SKRF2NDCMP3QHJYMCHHFMZO7MRQO6DQ2EMYG}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Workspace builds output to root target/, not per-package
POKER_WASM="$ROOT/target/wasm32-unknown-unknown/release/zk_poker.wasm"
SV_WASM="$ROOT/target/wasm32-unknown-unknown/release/zk_shuffle_verifier.wasm"
ENV_FILE="$ROOT/core-frontend/web/.env.local"

echo "══════════════════════════════════════════════════"
echo "  ZK Poker — Two-Contract Deploy"
echo "  Network  : $NETWORK"
echo "  Deployer : $DEPLOYER_KEY"
echo "══════════════════════════════════════════════════"

# ── 1. Build both contracts ──────────────────────────────────────────
echo ""
echo "▶ Building workspace (poker + shuffle_verifier)..."
cd "$ROOT"
cargo build --workspace --target wasm32-unknown-unknown --release
echo "   ✓ WASMs built"
echo "   Poker    : $POKER_WASM ($(du -sh "$POKER_WASM" | cut -f1))"
echo "   Verifier : $SV_WASM ($(du -sh "$SV_WASM" | cut -f1))"

# ── 2. Optimize WASMs (optional) ────────────────────────────────────
echo ""
echo "▶ Optimizing WASMs..."
if command -v wasm-opt &>/dev/null; then
    wasm-opt -Oz "$POKER_WASM" -o "$ROOT/target/wasm32-unknown-unknown/release/zk_poker.opt.wasm"
    wasm-opt -Oz "$SV_WASM" -o "$ROOT/target/wasm32-unknown-unknown/release/zk_shuffle_verifier.opt.wasm"
    FINAL_POKER="$ROOT/target/wasm32-unknown-unknown/release/zk_poker.opt.wasm"
    FINAL_SV="$ROOT/target/wasm32-unknown-unknown/release/zk_shuffle_verifier.opt.wasm"
    echo "   ✓ Optimized"
else
    echo "   ℹ  wasm-opt not found (brew install binaryen to shrink ~30%)"
    FINAL_POKER="$POKER_WASM"
    FINAL_SV="$SV_WASM"
fi

# ── 3. Resolve addresses ─────────────────────────────────────────────
echo ""
echo "▶ Resolving deployer address..."
DEPLOYER_ADDRESS=$(stellar keys address "$DEPLOYER_KEY")
echo "   ✓ Deployer: $DEPLOYER_ADDRESS"
[ -z "$ADMIN_ADDRESS" ] && ADMIN_ADDRESS="$DEPLOYER_ADDRESS"
echo "   ✓ Admin   : $ADMIN_ADDRESS"

# ── 4. Deploy ShuffleVerifier ────────────────────────────────────────
echo ""
echo "▶ Installing ShuffleVerifier WASM on $NETWORK..."
SV_HASH=$(stellar contract install \
    --wasm "$FINAL_SV" \
    --network "$NETWORK" \
    --source "$DEPLOYER_KEY")
echo "   ✓ WASM hash: $SV_HASH"

echo "▶ Deploying ShuffleVerifier contract..."
SV_CONTRACT=$(stellar contract deploy \
    --wasm-hash "$SV_HASH" \
    --network "$NETWORK" \
    --source "$DEPLOYER_KEY")
echo "   ✓ ShuffleVerifier: $SV_CONTRACT"

# ── 5. Deploy Poker Contract ─────────────────────────────────────────
echo ""
echo "▶ Installing Poker WASM on $NETWORK..."
POKER_HASH=$(stellar contract install \
    --wasm "$FINAL_POKER" \
    --network "$NETWORK" \
    --source "$DEPLOYER_KEY")
echo "   ✓ WASM hash: $POKER_HASH"

echo "▶ Deploying Poker contract..."
CONTRACT_ID=$(stellar contract deploy \
    --wasm-hash "$POKER_HASH" \
    --network "$NETWORK" \
    --source "$DEPLOYER_KEY")
echo "   ✓ Poker Contract: $CONTRACT_ID"

# ── 6. Initialize Poker Contract ─────────────────────────────────────
echo ""
echo "▶ Initializing Poker (admin=$ADMIN_ADDRESS, hub=$GAME_HUB_ADDRESS)..."
stellar contract invoke \
    --id "$CONTRACT_ID" \
    --network "$NETWORK" \
    --source "$DEPLOYER_KEY" \
    -- __constructor \
    --admin "$ADMIN_ADDRESS" \
    --game_hub "$GAME_HUB_ADDRESS"
echo "   ✓ Constructor done"

# ── 7. Register ShuffleVerifier ──────────────────────────────────────
echo ""
echo "▶ Registering ShuffleVerifier on Poker contract..."
stellar contract invoke \
    --id "$CONTRACT_ID" \
    --network "$NETWORK" \
    --source "$DEPLOYER_KEY" \
    -- set_shuffle_verifier \
    --verifier_addr "$SV_CONTRACT"
echo "   ✓ ShuffleVerifier registered"

# ── 8. Write .env.local ──────────────────────────────────────────────
echo ""
echo "▶ Writing $ENV_FILE..."
mkdir -p "$(dirname "$ENV_FILE")"
# Remove old values
{
    [ -f "$ENV_FILE" ] && grep -v "^NEXT_PUBLIC_POKER_CONTRACT_ID=\|^NEXT_PUBLIC_SHUFFLE_VERIFIER_ID=" "$ENV_FILE"
} > "$ENV_FILE.tmp" 2>/dev/null || true
cat "$ENV_FILE.tmp" > "$ENV_FILE" 2>/dev/null || true
rm -f "$ENV_FILE.tmp"

echo "# Soroban contract IDs (written by deploy.sh)" >> "$ENV_FILE"
echo "NEXT_PUBLIC_POKER_CONTRACT_ID=$CONTRACT_ID" >> "$ENV_FILE"
echo "NEXT_PUBLIC_SHUFFLE_VERIFIER_ID=$SV_CONTRACT" >> "$ENV_FILE"
echo "NEXT_PUBLIC_STELLAR_NETWORK=TESTNET" >> "$ENV_FILE"
echo "NEXT_PUBLIC_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org" >> "$ENV_FILE"
echo "   ✓ Written to .env.local"

# ── 9. Install frontend deps ─────────────────────────────────────────
echo ""
echo "▶ Installing frontend dependencies..."
cd "$ROOT/core-frontend/web"
npm install --prefer-offline 2>&1 | tail -5
echo "   ✓ npm install done"

# ── 10. Summary ───────────────────────────────────────────────────────
echo ""
echo "══════════════════════════════════════════════════"
echo "  ✅ Deployment Complete!"
echo "══════════════════════════════════════════════════"
echo "  Network          : $NETWORK"
echo "  Poker Contract   : $CONTRACT_ID"
echo "  ShuffleVerifier  : $SV_CONTRACT"
echo "  Poker WASM       : $POKER_HASH"
echo "  Verifier WASM    : $SV_HASH"
echo ""
echo "  To start the app:"
echo "    cd core-frontend/web && npm run dev"
echo ""
echo "  Then open http://localhost:3000 in two browser windows."
echo "══════════════════════════════════════════════════"
