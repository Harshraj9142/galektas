#!/bin/bash
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/build"
DEST="$ROOT/core-frontend/web/public/circuits"

echo "Copying ZK circuit artifacts to frontend public dir..."

CIRCUITS="card_commitment card_reveal zk_shuffle hand_compare range_proof"

for circuit in $CIRCUITS; do
    echo "-> $circuit"
    mkdir -p "$DEST/$circuit/${circuit}_js"
    cp "$BUILD/$circuit/$circuit.zkey"               "$DEST/$circuit/"
    cp "$BUILD/$circuit/vkey.json"                   "$DEST/$circuit/"
    cp "$BUILD/$circuit/${circuit}_js/$circuit.wasm" "$DEST/$circuit/${circuit}_js/"
done

echo ""
echo "Done! Contents:"
ls -lh "$DEST"
