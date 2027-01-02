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

- A model engine inside, with a suggested regular and uncensored model for your computer. Ollama, LM Studio and other servers still work.
- Windows and Linux versions.
- No limit on replies or steps, and a switch for full computer access under **Settings → What the model may do**. It's off until you turn it on.

On a Mac, the engine needs Apple Silicon (M1 or later) and macOS 13.3. On an older one, connect Ollama or LM Studio. Talking to the model needs macOS 26 on Apple Silicon. GitHub built these files from the code of this version, and installed and tried each one.
