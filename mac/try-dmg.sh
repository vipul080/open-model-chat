#!/bin/bash
# Installs the app from a disk image into a new folder, like someone who downloaded it, and runs its self-test.
set -euo pipefail
T=$(mktemp -d); mkdir "$T/disk" "$T/Applications"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$T/disk" "$1"
cp -R "$T/disk/Open Model Chat.app" "$T/Applications/"
hdiutil detach -quiet "$T/disk"
APP="$T/Applications/Open Model Chat.app"
codesign --verify --deep --strict "$APP"
lipo -archs "$APP/Contents/MacOS/Open Model Chat"
P="$APP/Contents/Resources/python-$(uname -m)/bin/python3.13"
if [ -x "$P" ]; then "$P" -I -B -c 'import ssl, ctypes, zlib, sys; print("Python", sys.version.split()[0], "from inside the app")'; else echo "No Python inside: a trial copy"; fi
PATH=/usr/bin:/bin "$APP/Contents/MacOS/Open Model Chat" --self-test
codesign --verify --deep --strict "$APP" && echo "Running it changed nothing inside"
