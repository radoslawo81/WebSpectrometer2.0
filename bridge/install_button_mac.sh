#!/bin/bash
# One-time setup of the "Bridge macOS" button: a small app in ~/Applications that opens the address
# webspectrometer-bridge:// by starting bridge/start_mac.command in Terminal. The address itself is
# ignored, so a web page can start the bridge but cannot pass anything to it.
# Run again after moving this folder. To remove: delete the app.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/Applications/WebSpectrometer Bridge.app"

if ! ls "$HERE"/sdk/*/lib/libPlayerOneCamera.dylib >/dev/null 2>&1; then
  "$HERE/setup_mac.sh"
fi
chmod +x "$HERE/start_mac.command" "$HERE/poa_bridge.py"

mkdir -p "$HOME/Applications"
rm -rf "$APP"
# The path goes in as an AppleScript string: escape \ and "
START="$(printf '%s' "$HERE/start_mac.command" | sed 's/[\\"]/\\&/g')"
osacompile -o "$APP" -e "on open location ignoredAddress" \
  -e "do shell script \"open -a Terminal \" & quoted form of \"$START\"" \
  -e "end open location"

PLIST="$APP/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string "io.github.radoslawo81.webspectrometer-bridge" "$PLIST"
plutil -replace CFBundleName -string "WebSpectrometer Bridge" "$PLIST"
plutil -replace LSUIElement -bool true "$PLIST"
plutil -replace CFBundleURLTypes -json \
  '[{"CFBundleURLName":"WebSpectrometer Bridge","CFBundleURLSchemes":["webspectrometer-bridge"]}]' "$PLIST"
codesign --force --deep --sign - "$APP" # the edited Info.plist needs a new local signature
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"

echo
echo "Gotowe: w programie kliknij \"Bridge macOS\". / Ready: click \"Bridge macOS\" in the app."
