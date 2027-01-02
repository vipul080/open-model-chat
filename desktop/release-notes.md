Open Model Chat for **Windows, Mac and Linux**, now with the model engine inside. Nothing else to install: no Ollama, LM Studio, Python or Terminal. Pick a model, download it once, and chat.

| | Download |
|---|---|
| **Windows** 10 and 11 | **Open-Model-Chat-Setup.exe** |
| **Mac**, macOS 12 or later | **Open-Model-Chat.dmg** |
| **Linux**: Ubuntu 24.04, Debian 13, Mint 22 or later | **Open-Model-Chat-linux-x64.deb** |
| **Linux**: others | **Open-Model-Chat-linux-x64.tar.gz** (unpack it, then run `./open-model-chat`) |

For Linux on ARM, take the files with `arm64` in the name.

**The first time you open it**, your computer warns you, because the app isn't signed with a paid developer certificate:

- **Windows:** click **More info**, then **Run anyway**.
- **Mac:** drag the app to **Applications** and open it. Close the message, go to **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**.

New in this version:

- **The model can see pictures.** Attach a photo, screenshot or drawing and ask about it. It can also open picture files itself, for example to check its own Blender render. The suggested models can all do this.
- **Delete models in the app:** **Get models** now lists the ones on your computer, how big they are, and a button to delete them.
- **The app tells you about new versions.** It asks GitHub a few times a day and sends nothing about you. You can turn it off under **Settings → This app**.
- **Better answers with tools off:** the model is no longer told about tools it can't use, which confused small models.

Got a model with version 3.3? To let it see pictures, delete it under **Get models** and download it again.

On a Mac, the engine needs Apple Silicon (M1 or later) and macOS 13.3. On an older one, connect Ollama or LM Studio. Talking to the model needs macOS 26 on Apple Silicon. GitHub built these files from the code of this version, and installed and tried each one.
