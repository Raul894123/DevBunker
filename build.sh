#!/usr/bin/env bash
# DevBunker One-Step Build Script for Linux & macOS
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "[1/3] Building embedded React/TypeScript web client..."
(cd "$ROOT_DIR/web" && npm install --no-audit --no-fund && npm run build)

echo "[2/3] Running Go unit and integration tests..."
(cd "$ROOT_DIR" && CGO_ENABLED=0 go test ./...)

echo "[3/3] Compiling single static executable ./devbunker..."
(cd "$ROOT_DIR" && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o devbunker ./cmd/devbunker)

echo "[OK] Build complete! Run: ./devbunker init && ./devbunker serve"
