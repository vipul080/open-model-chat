#!/bin/sh
# Puts Open Model Chat in your applications menu, from the folder this file is in. Keep that folder where it is afterwards.
HERE=$(dirname "$(readlink -f "$0")")
TO="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$TO"
cat > "$TO/open-model-chat.desktop" <<D
[Desktop Entry]
Type=Application
Name=Open Model Chat
Comment=Chat with open models on your own computer
Exec="$HERE/open-model-chat"
Icon=$HERE/icon.png
Terminal=false
Categories=Utility;
StartupWMClass=open-model-chat
Actions=quit;

[Desktop Action quit]
Name=Quit
Exec="$HERE/open-model-chat" --quit
D
echo "Done. Open Model Chat is in your applications menu."
