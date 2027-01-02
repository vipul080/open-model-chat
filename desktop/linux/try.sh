#!/bin/bash
# Installs the .deb like someone who downloaded it, opens it on a pretend screen, looks at it, closes it, and removes it again.
set -euo pipefail
sudo apt-get install -y -qq "$(readlink -f "$1")" >/dev/null
desktop-file-validate /usr/share/applications/open-model-chat.desktop && echo "Menu entry is right"
open-model-chat --self-test
answers() { curl -fs -m 3 http://127.0.0.1:18765/api/app | grep -q open-model-chat; }
until_() { for _ in $(seq 1 "$1"); do if "${@:2}"; then return 0; fi; sleep 0.5; done; return 1; }
closed() { ! answers; }
export DISPLAY=:77; Xvfb :77 -screen 0 1280x860x24 >/dev/null 2>&1 & SCREEN=$!
sleep 2
open-model-chat & APP=$!
until_ 120 answers || { echo "It didn't open"; exit 1; }
window() { xdotool search --name "Open Model Chat" >/dev/null 2>&1; }
until_ 120 window || { echo "No window appeared"; exit 1; }
sleep 12; import -window root "${2:-linux.png}"
open-model-chat --quit
until_ 60 closed || { echo "Quit left it running"; exit 1; }
wait $APP || true
echo "Quit stopped it"
kill $SCREEN
sudo apt-get remove -y -qq open-model-chat >/dev/null; test ! -e /opt/open-model-chat/app/app.py && echo "Removed: fine"
