# Open Model Chat

A clean, local chat app for **any open-source model**, with tools that let the model **create, edit and move files and folders**, and **run commands** like `npm install`, when you ask it to.

The downloadable app has a model engine inside: pick a model, download it once, and chat. Everything stays on your computer. If you already run models with Ollama, LM Studio, llama.cpp, MLX, vLLM or another server that speaks the OpenAI chat API, it works with those too.

## Download

| | | For |
|---|---|---|
| **Windows** | **[Open-Model-Chat-Setup.exe](https://github.com/vipul080/open-model-chat/releases/latest/download/Open-Model-Chat-Setup.exe)** | Windows 10 and 11 |
| **Mac** | **[Open-Model-Chat.dmg](https://github.com/vipul080/open-model-chat/releases/latest/download/Open-Model-Chat.dmg)** | macOS 12 or later |
| **Linux** | **[.deb](https://github.com/vipul080/open-model-chat/releases/latest/download/Open-Model-Chat-linux-x64.deb)** for Ubuntu 24.04, Debian 13, Mint 22 or later, **[.tar.gz](https://github.com/vipul080/open-model-chat/releases/latest/download/Open-Model-Chat-linux-x64.tar.gz)** for others | 64-bit PCs. ARM: [.deb](https://github.com/vipul080/open-model-chat/releases/latest/download/Open-Model-Chat-linux-arm64.deb), [.tar.gz](https://github.com/vipul080/open-model-chat/releases/latest/download/Open-Model-Chat-linux-arm64.tar.gz) |

Nothing else to install: no Terminal, Python, Node or Ollama.

**The first time you open it**, your computer warns you, because the app isn't signed with a paid developer certificate:

- **Windows** says "Windows protected your PC". Click **More info**, then **Run anyway**.
- **Mac**: drag the app to **Applications** and open it. Close the message, go to **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**.
- **Linux**: install the .deb with a double-click or `sudo apt install ./Open-Model-Chat-linux-x64.deb`. For the .tar.gz, unpack it and run `./open-model-chat`; `./add-to-menu.sh` puts it in your menu.

**Then get a model.** The app suggests two that suit your computer, a regular and an uncensored one, and starts the one you choose when it has arrived. There are thousands more under **Get models**.

Good to know:

- The engine uses your graphics card through Metal or Vulkan, and your processor if there is none, which is slower. 8 GB of memory is enough for small models, 16 GB or more is better.
- On a Mac, the engine needs Apple Silicon (M1 or later) and macOS 13.3. On an older one, connect Ollama or LM Studio.
- On Windows and Linux, the window is made by Edge, Chrome, Chromium or Brave. Without one of those, the page opens in your normal browser, and **Quit** is in the app's menu icon.

The apps are built from this code [by GitHub](.github/workflows/apps.yml), not on someone's own computer. To run or change the code yourself, see [Quick start](#quick-start).

## What it does

- **Chat history:** every chat is saved, with search inside chats, pinning, renaming and undo for deletes
- **Replies keep going** when you refresh, close the page or open another chat, and are there when you come back
- **See and undo file changes:** after each reply, a list of the files it changed, line by line, with Undo and Redo for one file or all of them
- **Branch** from any answer to try another direction in a new chat
- **Voice mode:** talk with the model and hear its answers as they're written. Tap the orb to interrupt. Commands still need a click. Speech is recognised on your own Mac (macOS 26 or later), never in the cloud
- **Dictate** into the message box, and have any answer **read out loud**
- **Show it pictures:** attach a photo, screenshot or drawing and ask about it. The model can also open picture files itself, for example to check its own Blender render. This needs a model that can see; in Get models those say *Sees pictures*
- **Mention files:** type `@` and part of a name to point the model at a file
- **Edit and try again:** change a message or ask for another answer; every version is kept (‹ 2 / 3 ›)
- **Readable answers:** Markdown, tables, maths and highlighted code, with copy, save and wrap on every code block
- **Preview** HTML and SVG the model writes, in a sealed frame
- **Files panel:** browse, read, edit, play and download what's in the workspace
- **Speed and memory:** tokens per second under each answer, and a meter for how full the model's memory is
- **Your own instructions**, saved prompts (type `/`), creativity, notifications and keyboard shortcuts
- **Get models:** search Hugging Face in the app, see which versions should run on your computer, and download them with pause, resume and a checksum check. In the app you can also see what each model takes up and delete it
- **GitHub:** connect your account, open your repositories in the chat, and save work back as a commit or pull request. [You see what would be sent first](#github)
- **Hear about new versions:** the app says when there is one. It asks GitHub a few times a day and sends nothing about you; turn it off under **Settings → This app**
- **A model engine inside** (llama.cpp): download a model and chat, without another program. Or connect your own server
- **Model menu** filled from whatever your server has loaded, or [switch between your own models](#switching-models) that don't fit in memory together
- **File uploads:** attach with the paperclip, drag and drop, or paste; files stream to `uploads/` in the workspace with a progress bar (up to 50 GB each by default, never overwritten)
- **File tools:** search, list, read (whole or in part), create folder, write, append, edit, rename/move, each shown as a card you can expand
- **Commands:** runs shell commands in the workspace (installs, builds, dev servers in the background), and **asks you to Allow or Deny each one**
- **⚡ Turbo mode:** one click to let commands run without asking
- **No limits** on the length of replies or the number of steps in the app, and any model you like
- **Full computer access (opt-in):** lets the file tools work anywhere on your computer. In the app it's a switch under **Settings → What the model may do**; otherwise start it with `--full-access`
- **Pictures:** connect an image generator and the model can make pictures in the chat (`--image-command`)
- **Share with a friend:** password-protected guest mode with commands turned off, ready to put behind a tunnel
- **Sandboxed file tools:** they only touch one workspace folder, and there is **no delete tool**
- **Thinking control** (Default / Fast / Balanced / Deep) for reasoning models that support it
- **Five colour themes** (Aurora, Ember, Nebula, Rose, Mono), each in light and dark, with an orb that swirls while the model works. Turn the movement off under **Settings → Moving effects**
- A layout that **works on a phone**
- **Tiny backend:** a few Python files using only the standard library, plus a React + Tailwind UI

## Quick start

This is for running it from the code. To just use it, [download the app](#download) instead.

You need **Python 3.9+** and **Node 18+** (Node is only used to build the UI once).

1. Start a model server (see [Backends](#backends) below). For example, with Ollama:

   ```sh
   ollama pull qwen3:8b
   ```

2. Run the app:

   ```sh
   git clone https://github.com/vipul080/open-model-chat.git
   cd open-model-chat
   ./run.sh
   ```

   The first run builds the UI, then opens http://127.0.0.1:8765. To update later, run `git pull` and start it again.

By default it connects to Ollama at `http://127.0.0.1:11434/v1`, and the model can only work inside `~/OpenModelChat-Workspace`.

## Options

```sh
./run.sh --backend http://127.0.0.1:1234/v1 \
         --model my-model-id \
         --workspace ~/Projects/sandbox \
         --port 8765
```

| Flag | Environment variable | Default | Meaning |
| --- | --- | --- | --- |
| `--backend` | `OMC_BACKEND` | `http://127.0.0.1:11434/v1` | OpenAI-compatible base URL |
| `--model` | `OMC_MODEL` | first model the server lists | Default model (you can switch in the UI) |
| `--api-key` | `OMC_API_KEY` | none | Sent as a Bearer token, if your server needs one |
| `--workspace` | `OMC_WORKSPACE` | `~/OpenModelChat-Workspace` | The only folder the model may read or change |
| `--port` | `OMC_PORT` | `8765` | UI port (always bound to `127.0.0.1`) |
| `--password` | `OMC_PASSWORD` | none | Require this password (HTTP Basic auth, any username). For sharing through a tunnel |
| `--no-commands` | `OMC_NO_COMMANDS=1` | off | Turn off the command tools; the model can only work with files |
| `--max-steps` | `OMC_MAX_STEPS` | `200` | Most tool steps the model may take for one message (`0` = no limit, as in the downloadable app; Stop always works) |
| `--max-upload-gb` | `OMC_MAX_UPLOAD_GB` | `50` | Largest upload in GB (capped at 100 MB in `--password` mode) |
| `--full-access` | `OMC_FULL_ACCESS=1` | off | File tools may read and write anywhere on this computer, not just the workspace. Refused together with `--password` |

## Backends

Any server with `/v1/models` and streaming `/v1/chat/completions` works. File tools need a model and server that support **tool calling** (function calling). Without that, turn **Tools** off under the message box and use it as a plain chat.

| Server | Start it | `--backend` |
| --- | --- | --- |
| [Ollama](https://ollama.com) | `ollama serve` | `http://127.0.0.1:11434/v1` (default) |
| [LM Studio](https://lmstudio.ai) | Developer tab → Start server | `http://127.0.0.1:1234/v1` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | `llama-server -m model.gguf --jinja --port 8080` | `http://127.0.0.1:8080/v1` |
| [MLX-LM](https://github.com/ml-explore/mlx-lm) (Apple Silicon) | `mlx_lm.server --model <repo> --port 8080` | `http://127.0.0.1:8080/v1` |
| [vLLM](https://github.com/vllm-project/vllm) | `vllm serve <repo> --enable-auto-tool-choice --tool-call-parser hermes` | `http://127.0.0.1:8000/v1` |
| [LookAtMyQuant](https://github.com/ShinMegamiBoson/lookatmyquant) | `lamq serve <model> --port 8080` | `http://127.0.0.1:8080/v1` |

**Notes.** The model keeps working notes for each chat with an `update_notes` tool (goal, checklist, facts it has verified, next step). The app shows the latest notes to the model at every step and reminds it to start notes on multi-step tasks, which keeps it on track and cuts down on made-up details. Click the **Notes** button at the top to see them; they are saved in `.chat-notes/` in the workspace.

**Voice.** Talking needs macOS 26 or later and Apple's command line tools (`xcode-select --install`). The first time, the app builds a small helper from `voice.swift` into `~/Library/Caches/open-model-chat`; it uses the speech recogniser built into macOS, so recordings stay on the Mac and are deleted right after they are written down. Your browser will ask for the microphone. Choose the language and the voice in **Settings → Voice**; a language your Mac doesn't have yet is downloaded from Apple when you press its button. Reading answers out loud uses the voices installed on your computer and works on any system. Voice is off in password mode.

**Where chats are kept.** Chats are stored in your browser (IndexedDB) for the address you open, so another browser, or `localhost` instead of `127.0.0.1`, has its own list. **Settings → Export all** saves every chat to one file; do that before clearing browser data.

**Replies run in the app, not in the page.** Refresh, close the tab or switch chats and the reply carries on; the page picks it up again when it's back. A command that needs your OK waits for you. **Stop** (or Esc) ends the reply right away and keeps what was written. Restarting the app does end a running reply. In `--password` mode a reply stops one minute after its reader leaves.

**Move a chat to another copy.** In the chat's **⋯** menu, **Export chat file** saves it, with the model's notes, as a `.json` file; **Import chats** in the other copy adds it to the list there. Files the chat mentions are not included, so copy them over yourself if the model still needs them. Only the version on screen is exported. You can also export readable text (`.md`). A chat file holds everything in the chat, including file contents and command output, so check it before sharing.

**Undo.** Before a file tool changes a file, the app keeps the old version in `.chat-undo/` in the workspace (the newest 1,000 changes, up to 300 MB; files over 5 MB are not kept). **Undo** puts it back, and **Redo** brings the change in again. If a file was changed again later, by you or by the model, it is left alone and the app says so. The model is told which of its changes you undid. Changes made by **commands** are not covered, and imported chats can't undo changes made in the other copy.

**Message while it works.** You can keep typing while a reply is running. A new message interrupts the current step (even mid-thinking), is added to the chat, and the step restarts with it. Messages that arrive as a reply ends are sent next; pressing Stop puts unsent ones back in the box.

**Long chats are kept small.** In every turn before your latest message, big tool outputs and file contents are cut to their first and last lines (the model can read the file again if it needs it). This is deterministic, so the server's prompt cache keeps working.

**Context size matters for long chats.** When a chat gets close to the model's limit, the app makes room by itself: it shortens old tool output, then drops the oldest messages and finished steps, and the model carries on from its notes. A reply that gets cut off is continued, and a broken tool call is retried up to 3 times in a row. With `--max-steps 0`, a job can go on for as long as it needs, but details from dropped steps can be forgotten, so start a New chat for a new topic. (Making room ahead of time needs a server that reports its context size, such as llama.cpp.) With llama.cpp you can raise the limit, e.g. `-c 262144 -np 1 --cache-type-k q8_0 --cache-type-v q8_0` for the model's full context with a compact cache.

Tool-calling quality depends heavily on the model. Recent Qwen, Llama, Mistral and similar instruction-tuned models handle it well; small or heavily quantized models slip more often. When a tool call is malformed or rejected, the app shows it as a failed card and nothing changes on disk.

## Switching models

If your computer only has room for one model at a time, `--models-command PROGRAM` lets the model menu close one and start another. The program is a script of yours that answers three commands:

| Command | What it does |
| --- | --- |
| `PROGRAM list` | prints `[{"id": "fast", "name": "Fast model", "hint": "Everyday work"}]` |
| `PROGRAM current` | prints the id of the model that's running, or nothing |
| `PROGRAM use ID` | stops the running model, starts this one at the `--backend` address, and ends with 0 once it answers. Otherwise it prints what went wrong |

Messages sent during a switch wait for the new model. You can't switch while a reply is being written, and guests can't switch at all.

## How the tools stay safe

- Uploads keep only the file's own name (no folders), go into `uploads/`, never overwrite, and hidden names like `.env` are refused. They are streamed to a temporary file and only renamed into place when complete, so a cancelled upload leaves nothing behind; an upload that would leave less than 1 GB of disk free is refused. The model reads at most 200 KB of a file at a time, so for very large files ask it to use commands (`head`, `grep`, a script).
- Every path is resolved and checked against the workspace folder. Anything outside it, including `../` tricks, absolute paths and symlinks pointing out, is refused.
- Searching skips hidden files, links, `node_modules` and files over 2 MB, and never leaves the workspace.
- There is no delete tool (Undo removes a file only if the model created it and it hasn't changed since, and keeps a copy). `write_file` can overwrite a file, and `rename_or_move` refuses to replace an existing target.
- The system prompt tells the model to use tools only when you ask, and to read a file before editing it.
- **Commands** start inside the workspace, and by default each one waits for you to click **Allow** in the chat. A command can still reach outside the workspace (it runs with your user's permissions), so read it before allowing it.
- **Turbo mode** skips that prompt. Only turn it on when you trust the model and are watching what it does. Background commands are stopped when the app exits.
- **Previews** run in a sandboxed frame that can't reach the app, your files or its storage. The Files panel only shows the workspace, never hidden files, and never opens a file as a web page. Pictures from the internet load only when you click them.
- The server binds to `127.0.0.1` only and rejects requests from other sites (checks on the `Host` and `Origin` headers), so web pages you visit can't drive it.

Still: point `--workspace` at a folder you're comfortable letting a model write to, and keep backups of anything important.

### Full-access mode

`--full-access` removes the workspace limit from the file tools: the model can read, create, edit and move files anywhere your user account can (relative paths still start in the workspace). The UI shows a **Full Mac access** badge while it's on. There is still no delete tool, and the model is told not to delete anything or open private data (chat histories, browser data, keys) unless you ask. It can't be combined with `--password`, so a shared copy never gets access to the whole computer. Prefer leaving Turbo off in this mode so you see every command before it runs.

## Making pictures

`--image-command PROGRAM` gives the model a `make_image` tool. The app runs `PROGRAM prompt width height output.png`, so a few lines of shell around any local image generator are enough. Pictures are saved in `images/` in the workspace and shown in the chat. Before each picture the app asks the model server to free its memory (`POST /v1/memory/release`, which Splash supports) and holds new messages back until the picture is done. With a server that can't do that, make sure both models fit in memory.

## Getting models

Open **Get models** in the side panel to search [Hugging Face](https://huggingface.co) for GGUF or MLX models, or paste a model's link.

- **Will it run here?** Each version is marked *Should run well*, *Tight fit* or *Too big*, from its file sizes and your computer's memory. It's an estimate. With the built-in engine or Splash, the app also says whether it can load that type of model.
- **Downloads** run one at a time, can be paused, and go on after a dropped connection or a restart. Every file is checked against the checksum on Hugging Face. Only data files are downloaded, never code, and 5 GB of disk space is always kept free.
- **Shared files** you already have from another version of the same model are used again instead of downloaded twice.
- Models are saved in `~/Models`; change that with `--models-dir`. In the app, a new model shows up in the model menu. Otherwise start it in your model server.
- Models that need you to accept terms or sign in can't be downloaded here. Guests (`--password`) can't search or download.

## GitHub

Choose **GitHub** in the side panel and press **Connect GitHub**. You need [GitHub CLI](https://cli.github.com) (`gh`), GitHub's own free tool. If it is already signed in, the app uses that account; if not, you get a code to enter on github.com. The app never sees your password or token.

- **Open in chat** copies a repository into the workspace, and the model can work on it there.
- **Save** sends a folder's changes to GitHub, to its branch or as a pull request. **Put on GitHub** makes a new repository from a folder, private unless you choose public.
- In the chat, the model can look things up on GitHub, get a repository, save your changes, open pull requests and issues, and comment.

Looking things up needs no question. **Anything that leaves your computer is shown first and waits for your yes, also with Turbo on.** The app refuses to send files that look like they hold passwords or keys, leaves out `.env` files and `node_modules`, never overwrites newer work on GitHub, and doesn't run a repository's git hooks. **Disconnect** stops the app from using GitHub and leaves you signed in to `gh`.

Commands are separate: if you allow the model to run `git` or `gh` with its command tool, or turn on Turbo, those commands aren't checked this way. In password mode GitHub is off.

## Sharing with someone else

Run a second, locked-down copy of the app with its own folder, a password and no command tools, then put a tunnel in front of it. The guest gets the same model; they can't run anything on your machine or reach files outside their folder.

```sh
python3 app.py --port 8766 --workspace ~/Guest-Workspace --no-commands --password 'a-long-random-password'
cloudflared tunnel --url http://127.0.0.1:8766    # prints an https://….trycloudflare.com link
```

Send them the link and the password (any username works). In password mode:

- Every request must log in; wrong passwords are slowed down.
- Requests from other websites are refused (the `Origin` must match the address they opened).
- Your workspace path and backend address are not shown to the guest.
- The app still listens only on `127.0.0.1`; only the tunnel can reach it. Stop the tunnel to stop sharing.

A quick tunnel's address changes every time it starts. [Tailscale](https://tailscale.com) is an alternative if you both use it.

**Chat log.** By default a guest's chats stay in their own browser. `--chat-log FOLDER` keeps a readable copy of new messages and answers in a folder on your computer, one file per chat. The page then always shows a notice saying that the owner can read the chats, and a page that hasn't shown the notice yet can't send messages until it is refreshed. The folder must be outside the workspace.

## The apps

| | Made of | Try it |
|---|---|---|
| Mac | `mac/App.swift`, a window around the page | `mac/build.sh` |
| Windows | `desktop/launcher.py`, an installer made with Inno Setup | `desktop/windows/build.ps1` |
| Linux | `desktop/launcher.py`, a .deb and a .tar.gz | `desktop/linux/build.sh` |

Each has Python and [llama.cpp](https://github.com/ggml-org/llama.cpp) inside, and starts `app.py --app FOLDER`. Settings and logs are in `%LOCALAPPDATA%\Open Model Chat` on Windows and `~/.local/share/open-model-chat` on Linux. Closing the window there stops the app. [GitHub](.github/workflows/apps.yml) installs and tries all of them before a version is published. To publish one, raise `version` in `web/package.json` and push a tag such as `v3.3.0`.

To use the built-in engine from the code, point to your own llama.cpp: `OMC_ENGINE=$(which llama-server) python3 desktop/launcher.py`.

On a Mac, closing the window keeps a running reply going; the Dock icon brings the window back. **File → Choose Workspace Folder…** picks the folder the model works in (`~/OpenModelChat-Workspace` at first). Settings are kept in `~/Library/Application Support/Open Model Chat`. The app keeps its own chats, separate from the browser's: move them with **Settings → Export all** and **Import chats**.

## Development

```sh
python3 app.py --backend http://127.0.0.1:11434/v1   # backend on :8765
cd web && npm install && npm run dev                  # UI with hot reload on :5173 (proxies /api)
```

A colour theme is one line in `web/src/index.css` (two hues, a strength and a grey tint) plus its name in `LOOKS` in `web/src/settings.jsx`. The headline font is [Chakra Petch](https://github.com/m4rc1e/Chakra-Petch) (SIL Open Font License), bundled with the app.

```
app.py          backend: tool loop, file and command tools, approvals, guest/password mode, streaming proxy, serves web/dist
voice.swift     speech to text on a Mac, built and run by app.py when voice is used
engine.py       the built-in engine: starts llama.cpp for a model in the models folder
hub.py          finds and downloads models
github.py       the GitHub connection
pictures.py     pictures in a chat
osbits.py       what differs between macOS, Windows and Linux
desktop/        the Windows and Linux apps
mac/            the Mac app
tests/check.py  checks files, commands, settings and the engine on any system
run.sh          builds the UI on first run and after an update, then starts app.py
web/src/        the React UI: store.js (chats and running replies), App.jsx (layout), and one file per part
```

## License

MIT
