#!/bin/bash
# Builds the .deb and the .tar.gz into desktop/build, for the kind of processor this runs on. Needs Python 3.12 or later and dpkg-deb.
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSION=$(sed -nE 's/^ *"version": *"([0-9.]+)".*/\1/p' web/package.json | head -1)
case $(uname -m) in x86_64) KIND=x64 DEB=amd64;; aarch64) KIND=arm64 DEB=arm64;; *) echo "Not for this processor"; exit 1;; esac
OUT="$PWD/desktop/build"; WORK=$(mktemp -d); P="$WORK/Open-Model-Chat"
mkdir -p "$OUT"
python3 desktop/parts.py "linux-$KIND" "$P"
cp desktop/icon.png desktop/linux/open-model-chat desktop/linux/add-to-menu.sh "$P/"
chmod 755 "$P/open-model-chat" "$P/add-to-menu.sh"
tar -C "$WORK" --owner=0 --group=0 -czf "$OUT/Open-Model-Chat-linux-$KIND.tar.gz" Open-Model-Chat

D="$WORK/deb"
mkdir -p "$D/DEBIAN" "$D/opt" "$D/usr/bin" "$D/usr/share/applications" "$D/usr/share/icons/hicolor/256x256/apps"
cp -R "$P" "$D/opt/open-model-chat"; rm "$D/opt/open-model-chat/add-to-menu.sh"
ln -s /opt/open-model-chat/open-model-chat "$D/usr/bin/open-model-chat"
cp desktop/icon.png "$D/usr/share/icons/hicolor/256x256/apps/open-model-chat.png"
sed 's#@RUN@#/usr/bin/open-model-chat#; s#@ICON@#open-model-chat#' desktop/linux/open-model-chat.desktop > "$D/usr/share/applications/open-model-chat.desktop"
cat > "$D/DEBIAN/control" <<C
Package: open-model-chat
Version: $VERSION
Architecture: $DEB
Maintainer: Open Model Chat <noreply@github.com>
Homepage: https://github.com/vipul080/open-model-chat
Section: utils
Priority: optional
Installed-Size: $(du -sk "$D/opt" | cut -f1)
Depends: libc6 (>= 2.38), libstdc++6, libgomp1, ca-certificates, xdg-utils
Recommends: libvulkan1, mesa-vulkan-drivers, git
Description: Chat with open models on your own computer
 Downloads and runs AI models on this computer, with tools to work on files.
C
chmod -R u+rwX,go+rX,go-w "$D"
dpkg-deb --root-owner-group -Zxz --build "$D" "$OUT/Open-Model-Chat-linux-$KIND.deb" >/dev/null
echo "Needs glibc $(find "$P/app/engine" -type f -exec objdump -T {} + 2>/dev/null | grep -o 'GLIBC_2\.[0-9]*' | sort -uV | tail -1)"
ls -lh "$OUT" | awk 'NR>1{print "BUILT", $5, $NF}'
