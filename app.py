#!/usr/bin/env python3
"""Open Model Chat: a local chat UI for any open-source model, with file and folder tools.

Works with any OpenAI-compatible server (Ollama, LM Studio, llama.cpp, MLX, vLLM,
LookAtMyQuant, ...). This app runs the tool loop itself and executes file actions
inside one workspace folder. It has no delete tool, on purpose.

Python 3.9+ standard library only.
"""
import argparse
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
DIST = (HERE / "web" / "dist").resolve()
MAX_STEPS = 12
MAX_READ = 200_000

# Set in main() from command-line flags / environment variables.
CFG = {
    "base_url": "http://127.0.0.1:11434/v1",
    "api_key": "",
    "model": "",
    "workspace": Path.home() / "OpenModelChat-Workspace",
    "port": 8765,
}

TOOLS = [
    {"type": "function", "function": {
        "name": "list_folder",
        "description": "List files and folders inside a folder of the workspace.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "Folder path relative to the workspace. Use '.' for the workspace itself."}},
            "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "read_file",
        "description": "Read a text file from the workspace.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "File path relative to the workspace."}},
            "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "create_folder",
        "description": "Create a folder (and any missing parent folders) in the workspace.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "Folder path relative to the workspace."}},
            "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "write_file",
        "description": "Create a new text file, or replace the whole content of an existing one. Missing parent folders are created.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "File path relative to the workspace."},
            "content": {"type": "string", "description": "The full text to write."}},
            "required": ["path", "content"]}}},
    {"type": "function", "function": {
        "name": "edit_file",
        "description": "Replace one exact piece of text in an existing file. old_text must appear exactly once.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "File path relative to the workspace."},
            "old_text": {"type": "string", "description": "Exact text currently in the file."},
            "new_text": {"type": "string", "description": "Text to put in its place."}},
            "required": ["path", "old_text", "new_text"]}}},
    {"type": "function", "function": {
        "name": "rename_or_move",
        "description": "Rename or move a file or folder within the workspace. Will not overwrite an existing target.",
        "parameters": {"type": "object", "properties": {
            "source": {"type": "string", "description": "Current path relative to the workspace."},
            "destination": {"type": "string", "description": "New path relative to the workspace."}},
            "required": ["source", "destination"]}}},
]


def system_prompt() -> str:
    return f"""You are a helpful assistant running locally on the user's computer.
You can work with files and folders using your tools, but ONLY when the user asks you to.
All paths are relative to the workspace folder: {CFG['workspace']}
Rules:
- Use tools only for what the user asked. Do not create, change or move anything they did not ask for.
- Before editing an existing file, read it first.
- You cannot delete files or folders. If asked, say so.
- After using tools, briefly tell the user what you did."""


class ToolError(Exception):
    pass


class ClientGone(Exception):
    pass


# ---------------------------------------------------------------- file tools

def safe_path(rel) -> Path:
    ws = CFG["workspace"]
    if not isinstance(rel, str) or not rel.strip():
        raise ToolError("path is required")
    p = Path(rel.strip()).expanduser()
    full = (p if p.is_absolute() else ws / p).resolve()
    if full != ws and ws not in full.parents:
        raise ToolError(f"'{rel}' is outside the workspace folder; only {ws} is allowed")
    return full


def show(p: Path) -> str:
    r = p.relative_to(CFG["workspace"])
    return "." if str(r) == "." else str(r)


def run_tool(name: str, args: dict) -> str:
    if name == "list_folder":
        p = safe_path(args.get("path") or ".")
        if not p.is_dir():
            raise ToolError(f"{show(p)} is not a folder")
        items = sorted(p.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
        lines = [f"[folder] {i.name}" if i.is_dir() else f"{i.name}  ({i.stat().st_size} bytes)" for i in items]
        return "\n".join(lines) or "(empty folder)"
    if name == "read_file":
        p = safe_path(args.get("path"))
        if not p.is_file():
            raise ToolError(f"{show(p)} does not exist or is not a file")
        try:
            return p.read_bytes()[:MAX_READ].decode("utf-8")
        except UnicodeDecodeError:
            raise ToolError("not a text file")
    if name == "create_folder":
        p = safe_path(args.get("path"))
        existed = p.is_dir()
        p.mkdir(parents=True, exist_ok=True)
        return f"folder {show(p)} {'already existed' if existed else 'created'}"
    if name == "write_file":
        p = safe_path(args.get("path"))
        content = args.get("content")
        if not isinstance(content, str):
            raise ToolError("content must be text")
        if p.is_dir():
            raise ToolError(f"{show(p)} is a folder")
        existed = p.exists()
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        return f"{'overwrote' if existed else 'created'} {show(p)} ({len(content.encode())} bytes)"
    if name == "edit_file":
        p = safe_path(args.get("path"))
        old, new = args.get("old_text"), args.get("new_text")
        if not isinstance(old, str) or not isinstance(new, str) or not old:
            raise ToolError("old_text and new_text are required")
        if not p.is_file():
            raise ToolError(f"{show(p)} does not exist")
        text = p.read_text(encoding="utf-8")
        n = text.count(old)
        if n != 1:
            raise ToolError(f"old_text found {n} times; it must appear exactly once. Read the file and try again.")
        p.write_text(text.replace(old, new, 1), encoding="utf-8")
        return f"edited {show(p)}"
    if name == "rename_or_move":
        src, dst = safe_path(args.get("source")), safe_path(args.get("destination"))
        if src == CFG["workspace"]:
            raise ToolError("cannot move the workspace itself")
        if not src.exists():
            raise ToolError(f"{show(src)} does not exist")
        if dst.exists():
            raise ToolError(f"{show(dst)} already exists; will not overwrite")
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(dst))
        return f"moved {show(src)} -> {show(dst)}"
    raise ToolError(f"unknown tool {name}")


# ---------------------------------------------------------------- model backend

def backend_request(path: str, body=None, timeout=1800):
    headers = {"Content-Type": "application/json"}
    if CFG["api_key"]:
        headers["Authorization"] = f"Bearer {CFG['api_key']}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(CFG["base_url"].rstrip("/") + path, data=data, headers=headers)
    return urllib.request.urlopen(req, timeout=timeout)


def list_models():
    with backend_request("/models", timeout=5) as r:
        data = json.load(r)
    return [m.get("id") for m in data.get("data", []) if m.get("id")]


def call_model(model, messages, effort, use_tools, on_event):
    """Stream one model turn. Calls on_event('content'|'reasoning', text). Returns (message, reasoning, usage)."""
    body = {"model": model, "messages": messages, "stream": True, "stream_options": {"include_usage": True}}
    if use_tools:
        body["tools"] = TOOLS
    if effort and effort != "default":
        body["reasoning_effort"] = effort
    resp, waited = None, 0.0
    while resp is None:
        try:
            resp = backend_request("/chat/completions", body)
        except urllib.error.HTTPError as e:
            if e.code in (400, 422) and ("reasoning_effort" in body or "stream_options" in body):
                # Some servers reject reasoning_effort or stream_options; retry with a plain request.
                body.pop("reasoning_effort", None)
                body.pop("stream_options", None)
            elif e.code in (429, 503) and waited < 180:
                # Single-request servers answer "busy" while finishing a previous reply; wait for it.
                on_event("status", "Model is busy, waiting…")
                time.sleep(2)
                waited += 2
            else:
                detail = e.read().decode("utf-8", "replace")[:300]
                raise RuntimeError(f"model server returned {e.code}: {detail}")

    content, reasoning, calls, usage = [], [], {}, None
    with resp as r:
        for raw in r:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                break
            obj = json.loads(data)
            if "error" in obj:
                err = obj["error"]
                raise RuntimeError(err.get("message", "model error") if isinstance(err, dict) else str(err))
            if obj.get("usage"):
                usage = obj["usage"]
            for ch in obj.get("choices") or []:
                d = ch.get("delta") or {}
                think = d.get("reasoning_content") or d.get("reasoning")
                if think:
                    reasoning.append(think)
                    on_event("reasoning", think)
                if d.get("content"):
                    content.append(d["content"])
                    on_event("content", d["content"])
                for tc in d.get("tool_calls") or []:
                    i = tc.get("index", len(calls))
                    cur = calls.setdefault(i, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                    if tc.get("id"):
                        cur["id"] = tc["id"]
                    fn = tc.get("function") or {}
                    if fn.get("name"):
                        cur["function"]["name"] += fn["name"]
                    if fn.get("arguments"):
                        a = fn["arguments"]
                        cur["function"]["arguments"] += a if isinstance(a, str) else json.dumps(a)
    msg = {"role": "assistant", "content": "".join(content)}
    if calls:
        msg["tool_calls"] = []
        for k in sorted(calls):
            c = calls[k]
            c["id"] = c["id"] or f"call_{k}_{len(messages)}"
            msg["tool_calls"].append(c)
    return msg, "".join(reasoning), usage


# ---------------------------------------------------------------- HTTP server

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, ctype, data: bytes):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json(self, obj, code=200):
        self._send(code, "application/json", json.dumps(obj).encode())

    def _local_only(self) -> bool:
        # Block DNS-rebinding and cross-site requests: only this machine's own pages may call the API.
        port = CFG["port"]
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost"):
            self._send(403, "text/plain", b"forbidden")
            return False
        origin = self.headers.get("Origin")
        allowed = {f"http://127.0.0.1:{port}", f"http://localhost:{port}", "http://127.0.0.1:5173", "http://localhost:5173"}
        if origin and origin not in allowed:
            self._send(403, "text/plain", b"forbidden origin")
            return False
        return True

    def do_GET(self):
        if not self._local_only():
            return
        if self.path == "/api/info":
            try:
                models, ready, error = list_models(), True, ""
            except Exception as e:
                models, ready, error = [], False, str(e)
            return self._json({"workspace": str(CFG["workspace"]), "backend": CFG["base_url"],
                               "models": models, "default_model": CFG["model"] or (models[0] if models else ""),
                               "model_ready": ready, "error": error})
        rel = self.path.split("?")[0].lstrip("/") or "index.html"
        f = (DIST / rel).resolve()
        if DIST not in f.parents or not f.is_file():
            f = DIST / "index.html"
        if not f.is_file():
            return self._send(500, "text/plain", b"UI not built yet: run `npm install && npm run build` in web/")
        types = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
                 ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon"}
        self._send(200, types.get(f.suffix, "application/octet-stream"), f.read_bytes())

    def do_POST(self):
        if not self._local_only():
            return
        if self.path != "/api/chat":
            return self._send(404, "text/plain", b"not found")
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            history = req["messages"]
            model = req.get("model") or CFG["model"]
            effort = req.get("effort") or "default"
            use_tools = req.get("tools", True)
        except Exception:
            return self._send(400, "text/plain", b"bad request")

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        def emit(kind, **data):
            try:
                self.wfile.write(f"data: {json.dumps({'type': kind, **data})}\n\n".encode())
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                raise ClientGone()

        messages = [{"role": "system", "content": system_prompt()}] + history
        try:
            if not model:
                models = list_models()
                model = models[0] if models else ""
            for _ in range(MAX_STEPS):
                emit("step")
                asst, reasoning, usage = call_model(model, messages, effort, use_tools, lambda k, t: emit(k, text=t))
                calls = asst.get("tool_calls") or []
                messages.append(asst)
                emit("message", message=asst, reasoning=reasoning, usage=usage)
                if not calls:
                    break
                for c in calls:
                    fn = c.get("function", {})
                    name = fn.get("name", "")
                    args = {}
                    try:
                        raw = fn.get("arguments") or "{}"
                        args = json.loads(raw) if isinstance(raw, str) else raw
                        result, ok = run_tool(name, args), True
                    except ToolError as e:
                        result, ok = f"Error: {e}", False
                    except Exception as e:
                        result, ok = f"Error: {type(e).__name__}: {e}", False
                    tmsg = {"role": "tool", "tool_call_id": c.get("id", ""), "content": result}
                    messages.append(tmsg)
                    emit("tool", name=name, args=args if isinstance(args, dict) else {}, result=result, ok=ok, message=tmsg)
            else:
                emit("error", text=f"Stopped after {MAX_STEPS} tool steps.")
            emit("done")
        except ClientGone:
            return  # browser closed or Stop pressed; closing the model stream stops generation
        except Exception as e:
            text = (f"Model server not reachable at {CFG['base_url']} ({e}). Is it running?"
                    if isinstance(e, urllib.error.URLError) and not isinstance(e, urllib.error.HTTPError)
                    else f"{type(e).__name__}: {e}")
            try:
                emit("error", text=text)
                emit("done")
            except ClientGone:
                pass


def main():
    env = os.environ.get
    ap = argparse.ArgumentParser(description="Local chat UI with file tools for any OpenAI-compatible model server.")
    ap.add_argument("--backend", default=env("OMC_BACKEND", CFG["base_url"]),
                    help="OpenAI-compatible base URL, e.g. http://127.0.0.1:11434/v1 (Ollama), "
                         "http://127.0.0.1:1234/v1 (LM Studio), http://127.0.0.1:8080/v1 (llama.cpp / lamq)")
    ap.add_argument("--model", default=env("OMC_MODEL", ""), help="model id to use by default (default: first one the server lists)")
    ap.add_argument("--api-key", default=env("OMC_API_KEY", ""), help="API key for the backend, if it needs one")
    ap.add_argument("--workspace", default=env("OMC_WORKSPACE", str(CFG["workspace"])), help="the only folder the model may read or change")
    ap.add_argument("--port", type=int, default=int(env("OMC_PORT", CFG["port"])), help="port for this UI (always bound to 127.0.0.1)")
    a = ap.parse_args()

    CFG.update(base_url=a.backend.rstrip("/"), model=a.model, api_key=a.api_key, port=a.port,
               workspace=Path(a.workspace).expanduser().resolve())
    CFG["workspace"].mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"Open Model Chat: http://127.0.0.1:{a.port}\n  backend:   {CFG['base_url']}\n  workspace: {CFG['workspace']}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()
