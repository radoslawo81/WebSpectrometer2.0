#!/bin/bash
# One-time setup of the Player One bridge on macOS: libusb from Homebrew + the Player One Camera SDK
set -euo pipefail
SDK_VERSION="${SDK_VERSION:-3.11.0}"
HERE="$(cd "$(dirname "$0")" && pwd)"
NAME="PlayerOne_Camera_SDK_MacOS_V${SDK_VERSION}"

if ! command -v brew >/dev/null; then
  echo "Homebrew is needed for libusb: https://brew.sh" >&2
  exit 1
fi
brew list libusb >/dev/null 2>&1 || brew install libusb

mkdir -p "$HERE/sdk"
if [ ! -d "$HERE/sdk/$NAME" ]; then
  curl -fL --progress-bar -o "$HERE/sdk/$NAME.tar.gz" \
    "https://player-one-astronomy.com/download/softwares/$NAME.tar.gz"
  tar -xzf "$HERE/sdk/$NAME.tar.gz" -C "$HERE/sdk"
  rm "$HERE/sdk/$NAME.tar.gz"
fi
echo "Ready. Start the bridge with: python3 \"$HERE/poa_bridge.py\""
