#!/usr/bin/env bash
# Publishes all Markdown pages from ./wiki/*.md to GitHub Wiki (DevBunker.wiki.git)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WIKI_SRC="$ROOT_DIR/wiki"
WIKI_URL="https://github.com/Raul894123/DevBunker.wiki.git"
TMP_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "[1/4] Checking GitHub Wiki repository availability..."
if ! git ls-remote "$WIKI_URL" >/dev/null 2>&1; then
  echo ""
  echo "[!] GitHub Wiki git repo does not exist yet ($WIKI_URL)."
  echo "    GitHub creates DevBunker.wiki.git only after saving the very first page in browser:"
  echo "    1. Open: https://github.com/Raul894123/DevBunker/wiki/_new"
  echo "    2. Click the green 'Save Page' button once (even with placeholder text)."
  echo "    3. Re-run: ./scripts/publish-wiki.sh"
  echo ""
  exit 1
fi

echo "[2/4] Cloning $WIKI_URL..."
git clone "$WIKI_URL" "$TMP_DIR"

echo "[3/4] Copying Wiki pages..."
cp "$WIKI_SRC"/*.md "$TMP_DIR"/

cd "$TMP_DIR"
git add *.md
if git diff --cached --quiet; then
  echo "[OK] GitHub Wiki is already up to date!"
  exit 0
fi

echo "[4/4] Committing and pushing Wiki pages to GitHub..."
git commit -m "docs(wiki): publish DevBunker Wiki pages"
git push origin HEAD
echo "[OK] Published all Wiki pages! Live at: https://github.com/Raul894123/DevBunker/wiki"
