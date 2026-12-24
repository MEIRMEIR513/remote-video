#!/usr/bin/env bash
# Start Remote Video. The server prints the local URL including the auth token.
# Usage: VIDEO_DIR=~/Videos PORT=8080 ./start.sh
set -euo pipefail
cd "$(dirname "$0")"
export VIDEO_DIR="${VIDEO_DIR:-$HOME/Videos}"
export PORT="${PORT:-8080}"
exec node server.js
