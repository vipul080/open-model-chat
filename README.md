# Open Model Chat

A clean, local chat app for **any open-source model**, with tools that let the model **create, edit and move files and folders** when you ask it to.

It works with any server that speaks the OpenAI chat API, so you can use it with whatever you already run: Ollama, LM Studio, llama.cpp, MLX, vLLM, LookAtMyQuant and others. Everything stays on your machine.

- **Streaming chat** with Markdown, code blocks and tables
- **Model menu** filled from whatever your server has loaded
- **File tools:** list, read, create folder, write, edit, rename/move, each shown as a card you can expand
- **Sandboxed:** the model can only touch one workspace folder, and there is **no delete tool**
- **Thinking control** (Default / Fast / Balanced / Deep) for reasoning models that support it
- **Light and dark mode**, with chat history saved in your browser
- **Tiny backend:** one Python file using only the standard library, plus a React + Tailwind UI

## Quick start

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

   The first run builds the UI, then opens http://127.0.0.1:8765.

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

## Backends

Any server with `/v1/models` and streaming `/v1/chat/completions` works. File tools need a model and server that support **tool calling** (function calling). Without that, turn **File tools** off in the header and use it as a plain chat.

| Server | Start it | `--backend` |
| --- | --- | --- |
| [Ollama](https://ollama.com) | `ollama serve` | `http://127.0.0.1:11434/v1` (default) |
| [LM Studio](https://lmstudio.ai) | Developer tab → Start server | `http://127.0.0.1:1234/v1` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | `llama-server -m model.gguf --jinja --port 8080` | `http://127.0.0.1:8080/v1` |
| [MLX-LM](https://github.com/ml-explore/mlx-lm) (Apple Silicon) | `mlx_lm.server --model <repo> --port 8080` | `http://127.0.0.1:8080/v1` |
| [vLLM](https://github.com/vllm-project/vllm) | `vllm serve <repo> --enable-auto-tool-choice --tool-call-parser hermes` | `http://127.0.0.1:8000/v1` |
| [LookAtMyQuant](https://github.com/ShinMegamiBoson/lookatmyquant) | `lamq serve <model> --port 8080` | `http://127.0.0.1:8080/v1` |

Tool-calling quality depends heavily on the model. Recent Qwen, Llama, Mistral and similar instruction-tuned models handle it well; small or heavily quantized models slip more often. When a tool call is malformed or rejected, the app shows it as a failed card and nothing changes on disk.

## How the file tools stay safe

- Every path is resolved and checked against the workspace folder. Anything outside it, including `../` tricks, absolute paths and symlinks pointing out, is refused.
- There is no delete tool. `write_file` can overwrite a file, and `rename_or_move` refuses to replace an existing target.
- The system prompt tells the model to use tools only when you ask, and to read a file before editing it.
- The server binds to `127.0.0.1` only and rejects requests from other sites (checks on the `Host` and `Origin` headers), so web pages you visit can't drive it.

Still: point `--workspace` at a folder you're comfortable letting a model write to, and keep backups of anything important.

## Development

```sh
python3 app.py --backend http://127.0.0.1:11434/v1   # backend on :8765
cd web && npm install && npm run dev                  # UI with hot reload on :5173 (proxies /api)
```

```
app.py          backend: tool loop, file tools, streaming proxy, serves web/dist
run.sh          builds the UI on first run, then starts app.py
web/src/App.jsx the React UI
```

## License

MIT
