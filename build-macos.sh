#!/usr/bin/env bash
# DevBunker Desktop (macOS .dmg + .zip) One-Step Build Script
# Usage: ./build-macos.sh        (builds native arch for this Mac)
#        ./build-macos.sh --all  (builds both Apple Silicon arm64 & Intel x64)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

for tool in go node npm python3 git; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "[ERR] Missing required tool in PATH: $tool"
    echo "      Install Go 1.24+, Node.js 20+, Python 3, and Git (or Xcode Command Line Tools)."
    exit 1
  fi
done

echo "[1/5] Building embedded React/TypeScript web UI..."
(cd "$ROOT_DIR/web" && npm install --no-audit --no-fund && npm run build)

echo "[2/5] Running Go unit & integration tests..."
(cd "$ROOT_DIR" && CGO_ENABLED=0 go test ./...)

echo "[3/5] Generating tactical app & Retina Menu Bar icons..."
python3 "$ROOT_DIR/desktop/scripts/gen-icons.py"

echo "[4/5] Installing Electron & electron-builder dependencies..."
(cd "$ROOT_DIR/desktop" && npm install --no-audit --no-fund)

ARCHS=()
if [[ "${1:-}" == "--all" ]]; then
  ARCHS=("arm64" "x64")
else
  HOST_ARCH="$(uname -m)"
  if [[ "$HOST_ARCH" == "arm64" ]]; then
    ARCHS=("arm64")
  else
    ARCHS=("x64")
  fi
fi

mkdir -p "$ROOT_DIR/bin" "$ROOT_DIR/dist"
export CSC_IDENTITY_AUTO_DISCOVERY="false"

echo "[5/5] Building macOS bundle(s): ${ARCHS[*]}..."
for EB_ARCH in "${ARCHS[@]}"; do
  if [[ "$EB_ARCH" == "arm64" ]]; then
    GO_ARCH="arm64"
  else
    GO_ARCH="amd64"
  fi

  echo "  -> Compiling bundled server (darwin/$GO_ARCH)..."
  (cd "$ROOT_DIR" && CGO_ENABLED=0 GOOS=darwin GOARCH="$GO_ARCH" go build -trimpath -ldflags="-s -w" -o "$ROOT_DIR/bin/devbunker-server" ./cmd/devbunker)
  chmod +x "$ROOT_DIR/bin/devbunker-server"

  echo "  -> Packaging .dmg and .zip ($EB_ARCH)..."
  rm -rf "$ROOT_DIR/desktop/dist"
  (cd "$ROOT_DIR/desktop" && npx electron-builder --mac dmg zip "--${EB_ARCH}")

  DMG_FILE=$(ls "$ROOT_DIR/desktop/dist/"*.dmg | head -n 1)
  ZIP_FILE=$(ls "$ROOT_DIR/desktop/dist/"*.zip | head -n 1)
  cp "$DMG_FILE" "$ROOT_DIR/dist/DevBunker-Desktop-macos-${EB_ARCH}.dmg"
  cp "$ZIP_FILE" "$ROOT_DIR/dist/DevBunker-Desktop-macos-${EB_ARCH}.zip"
done

echo ""
echo "[OK] macOS build complete! Artifacts inside $ROOT_DIR/dist/:"
ls -lh "$ROOT_DIR/dist/"DevBunker-Desktop-macos-*
echo ""
echo "Tip: When opening an unsigned local .app or sharing over LAN/Internet, clear macOS quarantine if prompted:"
echo "     xattr -cr /Applications/DevBunker.app"
