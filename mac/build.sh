#!/bin/bash
# Builds "Open Model Chat.app" and a .dmg into a new folder under mac/build.
#   mac/build.sh                    for trying it out: uses the Python on this Mac
#   mac/build.sh --with-python      for other people: puts Python for both kinds of Mac and the model engine inside (downloads 64 MB)
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(sed -nE 's/^ *"version": *"([0-9.]+)".*/\1/p' web/package.json | head -1)
OUT="$PWD/mac/build/$VERSION-$(date +%Y%m%d-%H%M%S)"; WORK=$(mktemp -d)
APP="$OUT/Open Model Chat.app"; RES="$APP/Contents/Resources"
# Python made to be moved around, from https://github.com/astral-sh/python-build-standalone
PY=3.13.18; PYDAY=20261215
SUM_arm64=d48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8
SUM_x86_64=f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0

[ -f web/dist/index.html ] || { echo "Build the page first: (cd web && npm ci && npm run build)"; exit 1; }
mkdir -p "$APP/Contents/MacOS" "$RES/app/web"
cp app.py engine.py github.py hub.py osbits.py pictures.py servers.py voice.swift LICENSE "$RES/app/"
cp -R web/dist "$RES/app/web/dist"

echo "Compiling $VERSION"
build() { swiftc -swift-version 5 -O -target "$1-apple-macos12.0" mac/App.swift -o "$WORK/main-$1" 2>"$WORK/$1.log"; }
build arm64 & ARM=$!
build x86_64 & INTEL=$!
# the speech helper needs macOS 26 to build and to run; without it the app just has no voice mode
swiftc -parse-as-library -O -target arm64-apple-macos26.0 voice.swift -o "$WORK/voice-helper" 2>"$WORK/voice.log" & VOICE=$!
swiftc -swift-version 5 mac/icon.swift -o "$WORK/icon" & ICON=$!
wait $ARM || { cat "$WORK/arm64.log"; exit 1; }
if wait $INTEL; then
  lipo -create "$WORK/main-arm64" "$WORK/main-x86_64" -output "$APP/Contents/MacOS/Open Model Chat"; echo "For Apple Silicon and Intel"
elif [ "${1:-}" = "--with-python" ]; then
  cat "$WORK/x86_64.log"; exit 1
else
  cp "$WORK/main-arm64" "$APP/Contents/MacOS/Open Model Chat"; echo "For Apple Silicon only: these developer tools can't build for Intel"
fi
if wait $VOICE; then cp "$WORK/voice-helper" "$RES/app/"; echo "Voice helper: yes"; else echo "Voice helper: no"; tail -3 "$WORK/voice.log"; fi
wait $ICON
"$WORK/icon" "$WORK/App.iconset"
iconutil -c icns "$WORK/App.iconset" -o "$RES/App.icns"

if [ "${1:-}" = "--with-python" ]; then
  V=${PY%.*}
  for a in arm64 x86_64; do
    name="cpython-$PY%2B$PYDAY-${a/arm64/aarch64}-apple-darwin-install_only_stripped.tar.gz"; sum="SUM_$a"
    curl -fsSL --retry 3 -o "$WORK/$a.tgz" "https://github.com/astral-sh/python-build-standalone/releases/download/$PYDAY/$name"
    echo "${!sum}  $WORK/$a.tgz" | shasum -a 256 -c -
    mkdir "$RES/python-$a"
    # everything but the parts an app like this never uses
    tar -xzf "$WORK/$a.tgz" -C "$RES/python-$a" --strip-components 1 --exclude "python/include" --exclude "python/share" --exclude "*/__pycache__" \
      --exclude "python/lib/tcl*" --exclude "python/lib/tk*" --exclude "python/lib/itcl*" --exclude "python/lib/thread*" --exclude "python/lib/libtcl*" --exclude "python/lib/libtk*" --exclude "python/lib/pkgconfig" \
      --exclude "python/lib/python$V/test" --exclude "python/lib/python$V/idlelib" --exclude "python/lib/python$V/tkinter" --exclude "python/lib/python$V/turtledemo" --exclude "python/lib/python$V/ensurepip" \
      --exclude "python/lib/python$V/config-*" --exclude "python/lib/python$V/site-packages/*" --exclude "*/_tkinter*" --exclude "*/_test*.so" \
      --exclude "python/bin/pip*" --exclude "python/bin/idle*" --exclude "python/bin/pydoc*" --exclude "python/bin/2to3*" --exclude "python/bin/*-config"
  done
  HERE="$RES/python-$(uname -m)/bin/python$V"
  "$HERE" -I -B desktop/parts.py mac-arm64 "$RES/app/engine"; chmod 755 "$RES/app/engine/llama-server"
  "$HERE" -I -m compileall -q -j 0 --invalidation-mode unchecked-hash "$RES/python-arm64/lib" "$RES/python-x86_64/lib" "$RES/app" >/dev/null
fi

cat > "$APP/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Open Model Chat</string>
<key>CFBundleDisplayName</key><string>Open Model Chat</string>
<key>CFBundleIdentifier</key><string>io.github.vipul080.open-model-chat</string>
<key>CFBundleExecutable</key><string>Open Model Chat</string>
<key>CFBundleIconFile</key><string>App</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$VERSION</string>
<key>CFBundleVersion</key><string>$VERSION</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSHumanReadableCopyright</key><string>Open source, MIT license</string>
<key>NSMicrophoneUsageDescription</key><string>So you can talk to the model. Your voice is turned into text on this Mac.</string>
<key>NSSpeechRecognitionUsageDescription</key><string>So what you say can be turned into text, on this Mac.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
P
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP" && echo "Signature is whole"
mkdir "$WORK/disk"; cp -R "$APP" "$WORK/disk/"; ln -s /Applications "$WORK/disk/Applications"
hdiutil create -quiet -volname "Open Model Chat" -srcfolder "$WORK/disk" -format UDZO "$OUT/Open-Model-Chat.dmg"
du -sh "$APP" "$OUT/Open-Model-Chat.dmg" | sed "s#$PWD/##"
echo "BUILT $OUT"
