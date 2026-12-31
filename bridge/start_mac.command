#!/bin/bash
# Starts the Player One bridge in this Terminal window (used by the "Bridge macOS" button of the app)
cd "$(dirname "$0")/.." || exit 1
if lsof -nP -iTCP:8765 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Mostek juz dziala w innym oknie. / The bridge is already running in another window."
  exit 0
fi
exec python3 bridge/poa_bridge.py
