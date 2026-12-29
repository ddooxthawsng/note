#!/usr/bin/env bash
set -euo pipefail

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 18+ not found. Please install Node.js first: https://nodejs.org" >&2
  exit 1
fi

BASE_URL="${TOOL_NOTE_BASE_URL:-https://thangdo-note.pages.dev}"
BASE_URL="${BASE_URL%/}"
DIR="$HOME/.tool-note"
mkdir -p "$DIR"
DEST="$DIR/tool-build-agent.mjs"

echo "[1/2] Downloading tool-build-agent.mjs from $BASE_URL..."
if [ -z "${HTTPS_PROXY:-}" ] && [ -n "${HTTP_PROXY:-${http_proxy:-}}" ]; then export HTTPS_PROXY="${HTTP_PROXY:-${http_proxy:-}}"; fi
curl -fsSL "$BASE_URL/tool-build-agent.mjs" -o "$DEST"

echo "[2/2] Installing and starting Local Build Agent..."
node "$DEST" --install
