#!/usr/bin/env bash
# Remote Video + Microsoft Dev Tunnel. Run: bash install-http.sh
# No sudo, no apt. ffmpeg is optional (only for mkv/avi transcode mode).
# Like remote-browser's http-devtunnel branch, the tunnel is published
# anonymously. TEMPORARY, for testing only: token auth is OFF by default
# in this script, so anyone with the tunnel URL can watch. To restore
# token auth, remove the REQUIRE_TOKEN line below (or run with
# REQUIRE_TOKEN=1).
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-8080}"
export VIDEO_DIR="${VIDEO_DIR:-$HOME/Videos}"
export PORT
export REQUIRE_TOKEN="${REQUIRE_TOKEN:-0}"
mkdir -p "$HOME/bin"
export PATH="$HOME/bin:$HOME/.local/bin:$HOME/.devtunnel/bin:$PATH"

echo "[1/3] Installing Microsoft Dev Tunnels CLI..."
if ! command -v devtunnel >/dev/null 2>&1; then
  curl -fsSL https://aka.ms/DevTunnelCliInstall | bash
  export PATH="$HOME/bin:$HOME/.local/bin:$HOME/.devtunnel/bin:$PATH"
fi
command -v devtunnel >/dev/null 2>&1 || { echo "Could not find devtunnel after installation."; exit 1; }

echo "[2/3] GitHub sign-in (device-code flow)..."
devtunnel user login -g

echo "[3/3] Starting the server and publishing its port via Dev Tunnel..."
node server.js &
SERVER_PID=$!
cleanup(){ kill "$SERVER_PID" 2>/dev/null || true; }
trap cleanup EXIT INT TERM
for i in $(seq 1 30); do
  # Any HTTP response (including 401) means the server is up.
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then echo "Server failed to start."; exit 1; fi
  sleep 1
done
echo "Open the tunnel URL below in your browser (token auth is OFF for testing)."
devtunnel host -p "$PORT" --allow-anonymous
