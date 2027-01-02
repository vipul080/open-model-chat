#!/usr/bin/env python3
"""Open Model Chat: a local chat UI for any open-source model, with file and folder tools.

Works with any OpenAI-compatible server (Ollama, LM Studio, llama.cpp, MLX, vLLM,
LookAtMyQuant, ...). This app runs the tool loop itself and executes file actions
inside one workspace folder. It has no delete tool, on purpose. Shell commands run in
the workspace only after the user clicks Allow in the UI (or turns on auto-run).

Python 3.9+ standard library only.
"""
import _thread
import argparse
import atexit
import base64
import codecs
import difflib
import fnmatch
import hashlib
import hmac
import http.client
import itertools
import json
import os
import queue
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # also when Python is started in isolated mode
import engine  # noqa: E402
import github  # noqa: E402
import hub  # noqa: E402
import osbits  # noqa: E402
import pictures  # noqa: E402
import servers  # noqa: E402

DIST = (HERE / "web" / "dist").resolve()
MAX_READ = 200_000
CMD_TIMEOUT = 300      # seconds for a foreground command
OUT_LIMIT = 8000       # characters of command output sent back to the model
UPLOAD_CHUNK = 4 * 1024 * 1024  # uploads are streamed to disk in pieces of this size
SHARED_MAX_UPLOAD = 100 * 1024 * 1024  # cap in password (shared) mode; quick tunnels cap requests near this anyway
UPLOAD_DIR = "uploads"         # uploads go here inside the workspace
APPROVAL_WAIT = 600    # seconds to wait for the user to click Allow / Deny
APPROVAL_WAIT_LONG = 12 * 3600  # the same, for replies that keep going while the page is closed
SHARED_GRACE = 60      # in shared mode, a reply nobody is watching stops after this many seconds
KEEP_RUNS = 50         # finished replies kept in memory for pages that come back later
API = 3                # raised when the page needs something new from this server
LOG_DIR = Path(tempfile.gettempdir()) / "open-model-chat"
PROCS = {}             # background process id -> {"proc", "log", "command"}
PENDING = {}           # approval id -> {"event", "allow"}
COMMAND_TOOLS = {"run_command"}  # tools that need the user's approval

# Set in main() from command-line flags / environment variables.
CFG = {
    "base_url": "http://127.0.0.1:11434/v1",
    "api_key": "",
    "model": "",
    "workspace": Path.home() / "OpenModelChat-Workspace",
    "port": 8765,
    "password": "",      # when set: HTTP Basic auth required, any host allowed (for sharing over a tunnel)
    "commands": True,    # False: no run_command / command_output / stop_command tools
    "full_access": False,  # True: file tools may use any path on this computer (local use only)
    "max_steps": 200,    # tool steps per message; 0 = no limit (the Stop button still works)
    "image_command": None,  # a program that makes a picture: gives the model the make_image tool
    "models_command": None,  # a program that lists your models and switches between them (see Switcher)
    "chat_log": None,    # a folder: keep a readable copy of every chat there; the page then shows a notice saying so
    "models_dir": Path.home() / "Models",  # downloaded models go here (the Get models page)
    "max_upload": 50 * 1024 ** 3,  # bytes per uploaded file (set with --max-upload-gb)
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
        "description": "Read a text file from the workspace. For a long file, read only the part you need with start_line and line_count.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "File path relative to the workspace."},
            "start_line": {"type": "integer", "description": "First line to read, counted from 1. Leave out to read from the start."},
            "line_count": {"type": "integer", "description": "How many lines to read. Leave out to read to the end."}},
            "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "look_at_picture",
        "description": "Look at a picture file with your own eyes: a PNG, JPEG or GIF in the workspace, such as a photo, a screenshot or a render you just made. "
                       "Use it to check how your work looks, then fix what is wrong. Pictures the user attaches are already shown to you.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "The picture's path relative to the workspace."}},
            "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "search_files",
        "description": "Find text in the files of a folder and everything below it. Returns file:line: text for each match, "
                       "and files whose name matches. Plain text, not a pattern; upper and lower case are the same. "
                       "Use this instead of reading many files to find something.",
        "parameters": {"type": "object", "properties": {
            "query": {"type": "string", "description": "The text to look for, e.g. a function name."},
            "path": {"type": "string", "description": "Folder to search, relative to the workspace. Default '.'."},
            "files": {"type": "string", "description": "Only files whose name fits, e.g. '*.py'. Leave out for all files."}},
            "required": ["query"]}}},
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
        "name": "append_file",
        "description": "Add text to the end of a file (creates it if missing). Use this to write large files in parts: "
                       "write_file with the first ~150 lines, then append_file for each next part.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "File path."},
            "content": {"type": "string", "description": "Text to add at the end."}},
            "required": ["path", "content"]}}},
    {"type": "function", "function": {
        "name": "update_notes",
        "description": "Save your working notes for this chat, replacing the previous notes. The app shows them back to you "
                       "at every step, so they keep you on track even when earlier messages are shortened. Keep them short "
                       "(under ~60 lines): the goal, a checklist plan ([x] done / [ ] to do), facts you have VERIFIED with tools "
                       "(file paths, what files contain, command results, errors), decisions, and the next step. "
                       "Never write guesses as facts. Notes are private scratch space, not a file in the workspace.",
        "parameters": {"type": "object", "properties": {
            "notes": {"type": "string", "description": "The complete new notes (Markdown)."}},
            "required": ["notes"]}}},
    {"type": "function", "function": {
        "name": "edit_file",
        "description": "Replace an exact piece of text in an existing file. old_text must appear exactly once, unless replace_all is true.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "File path relative to the workspace."},
            "old_text": {"type": "string", "description": "Exact text currently in the file."},
            "new_text": {"type": "string", "description": "Text to put in its place."},
            "replace_all": {"type": "boolean", "description": "Replace every place old_text appears (for renaming something in a file)."}},
            "required": ["path", "old_text", "new_text"]}}},
    {"type": "function", "function": {
        "name": "rename_or_move",
        "description": "Rename or move a file or folder within the workspace. Will not overwrite an existing target.",
        "parameters": {"type": "object", "properties": {
            "source": {"type": "string", "description": "Current path relative to the workspace."},
            "destination": {"type": "string", "description": "New path relative to the workspace."}},
            "required": ["source", "destination"]}}},
    {"type": "function", "function": {
        "name": "run_command",
        "description": f"Run a shell command ({osbits.SHELL}) on the user's computer, inside the workspace. The user must approve each command.{osbits.SHELL_HINT} "
                       "Use background=true for anything that keeps running, such as dev servers (npm run dev) or watchers; "
                       "it returns an id and the first output. Foreground commands time out after 5 minutes.",
        "parameters": {"type": "object", "properties": {
            "command": {"type": "string", "description": "The command line to run, e.g. 'npm install'."},
            "cwd": {"type": "string", "description": "Folder to run in, relative to the workspace. Default '.'."},
            "background": {"type": "boolean", "description": "Run without waiting for it to finish (servers, watchers)."}},
            "required": ["command"]}}},
    {"type": "function", "function": {
        "name": "command_output",
        "description": "Get the latest output and status of a background command started with run_command.",
        "parameters": {"type": "object", "properties": {
            "id": {"type": "string", "description": "The id run_command returned."}},
            "required": ["id"]}}},
    {"type": "function", "function": {
        "name": "stop_command",
        "description": "Stop a background command started with run_command.",
        "parameters": {"type": "object", "properties": {
            "id": {"type": "string", "description": "The id run_command returned."}},
            "required": ["id"]}}},
    {"type": "function", "function": {
        "name": "make_image",
        "description": "Make a picture from a description with an image generator on this computer. It takes a minute or more. "
                       "The picture is saved in the images folder of the workspace and the user sees it in the chat.",
        "parameters": {"type": "object", "properties": {
            "prompt": {"type": "string", "description": "What the picture shows, in detail: subject, style, light, colours, background."},
            "shape": {"type": "string", "enum": ["square", "wide", "tall"], "description": "Default square."},
            "name": {"type": "string", "description": "Short file name without an ending, e.g. 'red-fox'."}},
            "required": ["prompt"]}}},
]


def active_tools(model=""):
    off = set() if CFG["commands"] else {"run_command", "command_output", "stop_command"}
    if not CFG["image_command"]:
        off.add("make_image")
    if not can_see(model):
        off.add("look_at_picture")
    return [t for t in TOOLS if t["function"]["name"] not in off] + (github.TOOLS if GITHUB and GITHUB.ready() else [])


IMAGE_RULE = ("\n- When the user asks for a picture, image, drawing, logo or texture, use make_image and write a detailed prompt yourself. Make one unless they ask for more. "
              "They see it in the chat. You haven't seen it, unless you have the look_at_picture tool and open it, so don't claim how it turned out. You can't change a picture that is already made, only make a new one.")


EYES_RULE = ("\n- Pictures the user attaches are shown to you in the chat: look at them and answer, without using a tool. "
             "Use look_at_picture only for other picture files, and never read_file.")
NO_TOOLS = ("You are a helpful assistant running locally on the user's computer. Answer in the chat. You have no tools right now, so you can't open files, change them or run commands; "
            "if the user asks for that, tell them to turn on Tools below the message box. Do not guess: if you are not sure, say so.")


def system_prompt() -> str:
    if not CFG["commands"]:
        return f"""You are a helpful assistant.
You can work with files and folders using your tools, but ONLY when the user asks you to.
All paths are relative to the workspace folder. You cannot run commands or programs; if asked, say so
and give the user the command to run themselves.
Rules:
- Use tools only for what the user asked. Do not create, change or move anything they did not ask for.
- Before editing an existing file, read it first.
- To find something in files, use search_files, then read_file with start_line around the match. Don't read whole long files to look for one thing.
- For any task with more than about 3 steps: first call update_notes with the goal and a checklist plan.
  After each step that changes something or teaches you a fact, update the notes (tick items, record verified facts,
  write the next step). Before your final answer, check the notes and make sure every item is really done.
- Do not guess. Never claim a file, folder, function, package or command output exists or says something unless
  you have seen it with a tool in this chat. If you are not sure, check with a tool or say you are not sure.
- Never invent results: if you did not run or read something, say so.
- write_file content must be the file's full text as a string (for JSON files, the JSON text).
- For files longer than about 150 lines, write them in parts: write_file with the first part, then append_file for the rest.
- You cannot delete files or folders. If asked, say so.
- Files the user attaches are saved in the uploads/ folder; read them with read_file when the user refers to them. read_file only returns the first 200 KB, so for big files read the start, or (if you can run commands) use head, tail, grep or a script.
- After using tools, briefly tell the user what you did."""
    if CFG["full_access"]:
        where = (f"You have FULL ACCESS to this computer: file tools accept any path. Relative paths start in the workspace "
                 f"({CFG['workspace']}); use absolute paths or ~/... for anything else. Home folder: {Path.home()}")
    else:
        where = f"All paths are relative to the workspace folder: {CFG['workspace']}"
    return f"""You are a helpful assistant running locally on the user's computer.
You can work with files and folders, and run shell commands, using your tools, but ONLY when the user asks you to.
{where}
The computer runs {osbits.NAME}. Commands run on it with {osbits.SHELL}, inside the workspace, after the user approves each one.{osbits.SHELL_HINT}
Rules:
- Use tools only for what the user asked. Do not create, change or move anything they did not ask for.
- Before editing an existing file, read it first.
- To find something in files, use search_files, then read_file with start_line around the match. Don't read whole long files to look for one thing.
- For any task with more than about 3 steps: first call update_notes with the goal and a checklist plan.
  After each step that changes something or teaches you a fact, update the notes (tick items, record verified facts,
  write the next step). Before your final answer, check the notes and make sure every item is really done.
- Do not guess. Never claim a file, folder, function, package or command output exists or says something unless
  you have seen it with a tool in this chat. If you are not sure, check with a tool or say you are not sure.
- Never invent results: if you did not run or read something, say so.
- write_file content must be the file's full text as a string (for JSON files, the JSON text).
- For files longer than about 150 lines, write them in parts: write_file with the first part, then append_file for the rest.
- After writing or changing code, run it or its tests when you can, and fix what fails, instead of assuming it works.
- To run an app: install dependencies with a normal command (e.g. npm install), then start servers or watchers
  with run_command background=true, check command_output, and tell the user the URL to open.
- Never use commands to delete files or folders unless the user explicitly asks{"." if CFG["full_access"] else ", and never change anything outside the workspace unless the user explicitly asks."}
- Never open or read the user's chat histories, browser data, passwords, keys or other private files unless the user explicitly asks.
- If the user declines a command, do not retry it; ask what they would like instead.
- Files the user attaches are saved in the uploads/ folder; read them with read_file when the user refers to them. read_file only returns the first 200 KB, so for big files read the start, or (if you can run commands) use head, tail, grep or a script.
- After using tools, briefly tell the user what you did."""


class ToolError(Exception):
    pass


class ClientGone(Exception):
    pass


class BadToolCall(RuntimeError):
    """The model produced a tool call the server couldn't parse (often: it ran out of context mid-call)."""


def raise_backend_error(code, detail):
    if "Failed to parse tool call" in detail or "parse error" in detail:
        raise BadToolCall(detail)
    raise RuntimeError(f"model server returned {code}: {detail[:300]}")


_N_CTX = {"n": None, "at": 0.0}


GITHUB = None  # the GitHub connection (github.py); also off in password mode, so guests never act as you
SERVERS = None  # choosing the model server in the page (servers.py); only with --app
HUB = None  # the model finder (hub.py); stays off in password mode, so guests can't download anything


def with_key(url):
    return urllib.request.Request(url, headers={"Authorization": f"Bearer {CFG['api_key']}"} if CFG["api_key"] else {})


def engine_name():
    """The model server's own name if it gives one ("splash"), for checking which models it can load. "built-in": ours."""
    if isinstance(SWITCH, BuiltIn) and (SWITCH.engine.running() or not SERVERS.chosen):
        return "built-in"
    try:
        root = CFG["base_url"].rstrip("/")
        with urllib.request.urlopen(with_key((root if root.endswith("/v1") else root + "/v1") + "/models"), timeout=3) as r:
            return str((json.load(r).get("data") or [{}])[0].get("owned_by") or "").lower()
    except Exception:
        return "splash" if shutil.which("splash") and not CFG["base_url"].startswith("http://127.0.0.1:11434") else ""


def context_size():
    """Model context length from /props or /v1/models (None for servers that don't say). Checked again every minute."""
    if time.time() - _N_CTX["at"] > 60:
        n = None
        try:
            root = CFG["base_url"].rstrip("/")
            root = root[:-3] if root.endswith("/v1") else root
            try:
                with urllib.request.urlopen(with_key(root + "/props"), timeout=3) as r:
                    d = json.load(r)
                n = (d.get("default_generation_settings") or {}).get("n_ctx") or d.get("n_ctx")
            except urllib.error.HTTPError:  # not llama.cpp; Splash, vLLM and others list it with the model
                with urllib.request.urlopen(with_key(root + "/v1/models"), timeout=3) as r:
                    d = (json.load(r).get("data") or [{}])[0]
                n = d.get("context_length") or d.get("max_model_len")
                n = n if isinstance(n, int) and n > 0 else None
        except urllib.error.HTTPError:
            pass
        except Exception:
            n = _N_CTX["n"]  # busy or restarting: keep the last known size
        _N_CTX.update(n=n, at=time.time())
    return _N_CTX["n"]


_SEES = {"at": 0.0, "for": None, "yes": False}


def can_see(model=""):
    """Does the model that runs now understand pictures? Checked again every minute."""
    who = (CFG["base_url"], model or CFG["model"])
    if time.time() - _SEES["at"] > 60 or _SEES["for"] != who:
        root = CFG["base_url"].rstrip("/")
        _SEES.update(yes=pictures.server_sees(root[:-3] if root.endswith("/v1") else root, who[1], with_key), at=time.time())
        _SEES["for"] = who
    return _SEES["yes"]


def load_picture(path):
    """(type, bytes) of a picture in the chat, or None when it's gone or isn't one."""
    try:
        p = safe_path(path)
        if not p.is_file() or p.stat().st_size > pictures.MOST:
            return None
        data = p.read_bytes()
    except (ToolError, OSError):
        return None
    what = pictures.kind(data[:16])
    return (what[0], data) if what else None


def look_at_picture(args):
    """-> (what the model reads, the path of the copy it's shown)"""
    p = safe_path(args.get("path"))
    if not p.is_file():
        raise ToolError(f"{show(p)} does not exist or is not a file")
    if p.stat().st_size > pictures.MOST:
        raise ToolError(f"this picture is too big to look at ({fmt_bytes(p.stat().st_size)}, the most is {fmt_bytes(pictures.MOST)}). Make a smaller copy first")
    try:
        name = pictures.keep(CFG["workspace"] / pictures.FOLDER, p.read_bytes())
    except ValueError as e:
        raise ToolError(f"{e} Convert it to PNG first, then look at that")
    return f"Opened {show(p)}. It's shown to you below.", f"{pictures.FOLDER}/{name}"


# ---------------------------------------------------------------- file tools

def safe_path(rel) -> Path:
    ws = CFG["workspace"]
    if not isinstance(rel, str) or not rel.strip():
        raise ToolError("path is required")
    p = Path(rel.strip()).expanduser()
    full = (p if p.is_absolute() else ws / p).resolve()
    if CFG["full_access"]:
        return full
    if full != ws and ws not in full.parents:
        where = "the shared folder" if CFG["password"] else str(ws)
        raise ToolError(f"'{rel}' is outside the workspace folder; only {where} is allowed")
    return full


def show(p: Path) -> str:
    if p != CFG["workspace"] and CFG["workspace"] not in p.parents:
        return p.as_posix().replace(Path.home().as_posix(), "~", 1)
    r = p.relative_to(CFG["workspace"])
    return r.as_posix()


def run_tool(name: str, args: dict) -> str:
    if name == "make_image" and CFG["image_command"]:
        return make_image(args)
    if name in ("github_look", "github_get"):
        return github_read(name, args)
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
        return read_text_file(p, args.get("start_line"), args.get("line_count"))
    if name == "search_files":
        return search_files(args)
    if name == "create_folder":
        p = safe_path(args.get("path"))
        existed = p.is_dir()
        p.mkdir(parents=True, exist_ok=True)
        return f"folder {show(p)} {'already existed' if existed else 'created'}"
    if name == "write_file":
        p = safe_path(args.get("path"))
        content = args.get("content")
        if isinstance(content, (dict, list)):  # models often send JSON files as objects
            content = json.dumps(content, indent=2, ensure_ascii=False) + "\n"
        elif isinstance(content, (int, float, bool)):
            content = str(content)
        if not isinstance(content, str):
            raise ToolError("content must be text")
        if p.is_dir():
            raise ToolError(f"{show(p)} is a folder")
        existed = p.exists()
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "w", encoding="utf-8", newline="") as f:  # the line ends exactly as given, also on Windows
            f.write(content)
        return f"{'overwrote' if existed else 'created'} {show(p)} ({len(content.encode())} bytes)"
    if name == "append_file":
        p = safe_path(args.get("path"))
        content = args.get("content")
        if not isinstance(content, str):
            raise ToolError("content must be text")
        if p.is_dir():
            raise ToolError(f"{show(p)} is a folder")
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "a", encoding="utf-8", newline="") as f:
            f.write(content)
        return f"appended {len(content.encode())} bytes to {show(p)} (now {p.stat().st_size} bytes)"
    if name == "edit_file":
        p = safe_path(args.get("path"))
        old, new = args.get("old_text"), args.get("new_text")
        if not isinstance(old, str) or not isinstance(new, str) or not old:
            raise ToolError("old_text and new_text are required")
        if not p.is_file():
            raise ToolError(f"{show(p)} does not exist")
        with open(p, encoding="utf-8", newline="") as f:  # keep the file's own line endings
            text = f.read()
        if "\r\n" in text and "\r\n" not in old:
            old, new = old.replace("\n", "\r\n"), new.replace("\r\n", "\n").replace("\n", "\r\n")
        n, every = text.count(old), args.get("replace_all") in (True, "true")
        if n == 0 or (n > 1 and not every):
            raise ToolError(f"old_text found {n} times; it must appear exactly once"
                            + (" (or set replace_all). Add more of the surrounding text" if n else ". Read the file") + " and try again.")
        with open(p, "w", encoding="utf-8", newline="") as f:
            f.write(text.replace(old, new))
        return f"edited {show(p)}" + (f" ({n} places)" if n > 1 else "")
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
    if name in ("run_command", "command_output", "stop_command") and not CFG["commands"]:
        raise ToolError("commands are turned off on this server")
    if name == "run_command":
        return run_command(args)
    if name == "command_output":
        pr = get_proc(args.get("id"))
        state = "still running" if pr["proc"].poll() is None else f"exited with code {pr['proc'].returncode}"
        return f"{pr['command']!r}: {state}\n{clip(read_log(pr['log'])) or '(no output yet)'}"
    if name == "stop_command":
        pr = get_proc(args.get("id"))
        if pr["proc"].poll() is not None:
            return f"already exited with code {pr['proc'].returncode}"
        kill_tree(pr["proc"])
        return f"stopped {pr['command']!r}"
    raise ToolError(f"unknown tool {name}")


GITHUB_MAX = 60_000  # characters of one answer from GitHub given to the model


def need_github():
    if not GITHUB or not GITHUB.ready():
        raise ToolError("GitHub isn't connected. The user can connect it with GitHub in the side panel.")
    return GITHUB


def github_read(name: str, args: dict) -> str:
    gh, run = need_github(), getattr(CUR, "run", None)

    def started(proc):  # so Stop also stops a download
        if run:
            run.proc = proc
            if run.cancelled.is_set():
                kill_tree(proc)
    try:
        text = gh.look(args) if name == "github_look" else gh.get(args.get("repo"), started)["text"]
    except github.GitHubError as e:
        raise ToolError(str(e))
    return text if len(text) <= GITHUB_MAX else text[:GITHUB_MAX] + f"\n[cut here: {len(text) - GITHUB_MAX} more characters]"


def github_send(run, name: str, args: dict) -> str:
    """Save or post something on GitHub. The user always sees exactly what goes out first, also with Turbo on."""
    gh = need_github()
    try:
        plan = gh.plan_save(safe_path(args.get("folder")), args) if name == "github_save" else gh.plan_post(args)
        try:
            if not run.approved(name, {"plan": plan.show}, "Sending to GitHub"):
                raise ToolError("the user declined. Nothing was sent to GitHub")
            return gh.carry_out(plan)
        finally:
            plan.drop()
    except github.GitHubError as e:
        raise ToolError(str(e))


def read_text_file(p: Path, start=None, count=None) -> str:
    def whole(v, name):
        if v in (None, ""):
            return None
        try:
            v = int(v)
        except (TypeError, ValueError):
            raise ToolError(f"{name} must be a number")
        if v < 1:
            raise ToolError(f"{name} must be 1 or more")
        return v
    start, count = whole(start, "start_line"), whole(count, "line_count")
    try:
        if start is None and count is None:
            with open(p, "rb") as f:
                data = f.read(MAX_READ + 1)
            cut = len(data) > MAX_READ
            text = codecs.getincrementaldecoder("utf-8")().decode(data[:MAX_READ], not cut)  # a letter cut in half is fine
            return text + (f"\n[Only the first {fmt_bytes(MAX_READ)} of {fmt_bytes(p.stat().st_size)} is shown. "
                           "Use start_line to read further, or search_files.]" if cut else "")
        start, out, size, total = start or 1, [], 0, 0
        with open(p, encoding="utf-8", newline="") as f:
            for total, line in enumerate(iter(lambda: f.readline(MAX_READ), ""), 1):
                if total >= start and (count is None or total < start + count) and size < MAX_READ:
                    out.append(line)
                    size += len(line)
    except UnicodeDecodeError:
        raise ToolError("not a text file" + (". It's a picture: use look_at_picture to see it" if can_see() and load_picture(str(p)) else ""))
    if not out:
        raise ToolError(f"{show(p)} has only {total} lines")
    return f"[Lines {start}-{start + len(out) - 1} of {total}. This line is not part of the file.]\n" + "".join(out)


SKIP_DIRS = {"node_modules", "__pycache__", "venv", "site-packages"}  # and everything hidden
SEARCH_MAX, SEARCH_TIME, SEARCH_FILE_MAX = 100, 10, 2 * 1024 * 1024


def search_files(args: dict) -> str:
    query, top = args.get("query"), safe_path(args.get("path") or ".")
    only = args.get("files") if isinstance(args.get("files"), str) and args["files"].strip() else "*"
    if not isinstance(query, str) or not query.strip():
        raise ToolError("query is required")
    if "\n" in query.strip():
        raise ToolError("search for one line of text at a time")
    if not top.is_dir():
        raise ToolError(f"{show(top)} is not a folder; use read_file for a single file" if top.exists() else f"{show(top)} does not exist")
    want, names, hits, seen, stopped, end = query.strip().lower(), [], [], 0, "", time.time() + SEARCH_TIME
    for folder, dirs, files in os.walk(top):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS)
        for n in sorted(files):
            f = Path(folder) / n
            if n.startswith(".") or not fnmatch.fnmatch(n.lower(), only.strip().lower()) or f.is_symlink():  # a link may lead outside
                continue
            if time.time() > end:
                stopped = f"stopped after {SEARCH_TIME} seconds; search a smaller folder"
            elif len(hits) >= SEARCH_MAX:
                stopped = f"stopped at {SEARCH_MAX} matches; use a more exact query or a smaller folder"
            if stopped:
                break
            if want in n.lower() and len(names) < 30:
                names.append(show(f))
            try:
                if not f.is_file() or f.stat().st_size > SEARCH_FILE_MAX:
                    continue
                data = f.read_bytes()
            except OSError:
                continue
            if b"\0" in data[:8192]:
                continue
            seen += 1
            text = data.decode("utf-8", "replace")
            if want not in text.lower():
                continue
            for i, line in enumerate(text.split("\n"), 1):
                at = line.lower().find(want)
                if at >= 0 and len(hits) < SEARCH_MAX:
                    a = max(0, at - 80) if len(line) > 220 else 0
                    hits.append(f"{show(f)}:{i}: {'...' if a else ''}{line[a:a + 220].strip()}")
        if stopped:
            break
    out = (["File names that match:"] + names + [""] if names else []) + (hits or [f"no text matches in {seen} files"])
    return "\n".join(out + ([f"({stopped})"] if stopped else []))


# ---------------------------------------------------------------- undo for file changes
# Before a file tool changes something, the old version is kept in the workspace, so the user can take the change back.

UNDO_DIR = ".chat-undo"
UNDO_FILE_MAX = 5 * 1024 * 1024       # bigger files are changed without an undo copy
UNDO_KEEP, UNDO_BYTES = 1000, 300 * 1024 * 1024
DIFF_LINES, DIFF_CHARS = 3000, 20_000
UNDO_LOCK = threading.Lock()
WRITERS = {"write_file", "append_file", "edit_file", "rename_or_move"}


def undo_dir() -> Path:
    return CFG["workspace"] / UNDO_DIR


def peek(p: Path):
    """A file's content: None if there is no file, False if it is too big to keep."""
    if not p.is_file():
        return None
    return p.read_bytes() if p.stat().st_size <= UNDO_FILE_MAX else False


def digest(data):
    return None if data is None else hashlib.sha256(data).hexdigest()


def line_diff(before: bytes, after: bytes) -> dict:
    """What changed, as lines marked ' ', '+', '-' under '@@ line @@' headings."""
    try:
        a, b = (x.decode("utf-8").splitlines() for x in (before or b"", after or b""))
    except UnicodeDecodeError:
        return {}
    head, short = 0, min(len(a), len(b))
    while head < short and a[head] == b[head]:
        head += 1
    tail = 0
    while tail < short - head and a[-1 - tail] == b[-1 - tail]:
        tail += 1
    if max(len(a), len(b)) - head - tail > DIFF_LINES:  # comparing these line by line would take too long
        return {"added": len(b) - head - tail, "removed": len(a) - head - tail}
    lo = max(0, head - 3)
    a, b = a[lo:len(a) - max(0, tail - 3)], b[lo:len(b) - max(0, tail - 3)]
    added = removed = 0
    out = []
    for group in difflib.SequenceMatcher(None, a, b, autojunk=False).get_grouped_opcodes(3):
        out.append(f"@@ {lo + group[0][3] + 1} @@")
        for tag, a1, a2, b1, b2 in group:
            if tag == "equal":
                out += [" " + x for x in a[a1:a2]]
                continue
            out += ["-" + x for x in a[a1:a2]] + ["+" + x for x in b[b1:b2]]
            added, removed = added + b2 - b1, removed + a2 - a1
    text = "\n".join(out)
    return {"added": added, "removed": removed, "diff": text if len(text) <= DIFF_CHARS else text[:DIFF_CHARS].rsplit("\n", 1)[0] + "\n@@ more @@"}


def tidy_undo():
    """Forget the oldest changes once there are too many."""
    files = {}
    for f in undo_dir().iterdir():
        if re.fullmatch(r"[0-9a-f]{32}\.(json|old|new)", f.name):
            files.setdefault(f.name[:32], []).append(f)
    newest = sorted(files.values(), key=lambda fs: max(f.stat().st_mtime for f in fs), reverse=True)
    size = 0
    for i, fs in enumerate(newest):
        size += sum(f.stat().st_size for f in fs)
        if i >= UNDO_KEEP or size > UNDO_BYTES:
            for f in fs:
                f.unlink()


def run_tracked(name: str, args: dict):
    """Run a tool. For one that changes files, also say what changed, and keep what is needed to undo it."""
    if name not in WRITERS:
        return run_tool(name, args), None
    if name == "rename_or_move":
        src, dst = safe_path(args.get("source")), safe_path(args.get("destination"))
        result = run_tool(name, args)
        rec, old = {"kind": "move", "path": str(dst), "from": str(src)}, None
        change = {"kind": "move", "path": show(dst), "from": show(src)}
    else:
        p = safe_path(args.get("path"))
        old = peek(p)
        result = run_tool(name, args)
        new = peek(p)
        if old is False or new is False:
            return result, {"kind": "file", "path": show(p), "big": True}
        if old == new:
            return result, None
        rec = {"kind": "file", "path": str(p), "before": digest(old), "after": digest(new)}
        change = {"kind": "file", "path": show(p), "created": old is None, **line_diff(old, new)}
    cid = uuid.uuid4().hex
    try:
        with UNDO_LOCK:
            undo_dir().mkdir(exist_ok=True)
            if old is not None:
                (undo_dir() / f"{cid}.old").write_bytes(old)
            (undo_dir() / f"{cid}.json").write_text(json.dumps(rec), "utf-8")
            tidy_undo()
        change["id"] = cid
    except OSError:
        pass  # the change itself worked; there is just no undo for it
    return result, change


def undo_change(cid, redo=False):
    """Take one change back (or put it back). Refuses if the file is not as that change left it, so nothing newer is lost."""
    if not isinstance(cid, str) or not re.fullmatch(r"[0-9a-f]{32}", cid):
        raise ToolError("unknown change")
    note = undo_dir() / f"{cid}.json"
    try:
        rec = json.loads(note.read_text("utf-8"))
    except (OSError, ValueError):
        raise ToolError("This change is too old to undo.")
    if bool(rec.get("undone")) != redo:
        return  # already done, for example from another copy of this chat
    p = safe_path(rec["path"])
    if rec["kind"] == "move":
        here, there = safe_path(rec["from"]), p
        if not redo:
            here, there = there, here
        if not here.exists() or there.exists():
            raise ToolError(f"{show(here)} can't be moved back, because files there have changed since.")
        there.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(here), str(there))
    else:
        now, want = peek(p), rec["before"] if redo else rec["after"]
        if p.is_dir() or now is False or digest(now) != want:
            raise ToolError(f"{show(p)} has changed since, so it was left alone. If the model changed it again later, undo that first.")
        if not redo and now is not None:
            (undo_dir() / f"{cid}.new").write_bytes(now)
        back = rec["after"] if redo else rec["before"]
        if back is None:
            p.unlink()  # the model created this file; its content is kept in .new
        else:
            data = (undo_dir() / f"{cid}.{'new' if redo else 'old'}").read_bytes()
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
    rec["undone"] = not redo
    note.write_text(json.dumps(rec), "utf-8")


# ---------------------------------------------------------------- voice
# Speech to text with the recogniser built into macOS 26 and later, through voice.swift. What you say stays on this Mac.

VOICE_SRC = HERE / "voice.swift"
VOICE_MAX = 30 * 1024 * 1024  # bytes of sound for one thing said
VOICE_LOCK = threading.Lock()
_VOICE = {"ok": None}
VOICE_HELPER = HERE / "voice-helper"  # already built, in the Mac app


def voice_possible() -> bool:
    """Whether this computer can do it at all. Never for a shared copy: that would be someone else's voice on your Mac."""
    if _VOICE["ok"] is None:
        ok = sys.platform == "darwin" and VOICE_SRC.is_file()
        if ok:
            try:  # Python's own answer can be wrong here: older builds are told an older version
                v = subprocess.run(["/usr/bin/sw_vers", "-productVersion"], capture_output=True, text=True, timeout=10).stdout
                # without the developer tools, /usr/bin/swiftc only opens a window that offers to install them
                ok = int(v.split(".")[0]) >= 26 and (VOICE_HELPER.is_file() or subprocess.run(["/usr/bin/xcode-select", "-p"], capture_output=True, timeout=10).returncode == 0)
            except (OSError, ValueError, subprocess.SubprocessError):
                ok = False
        _VOICE["ok"] = ok
    return _VOICE["ok"] and not CFG["password"]


def voice(*args, timeout=90) -> dict:
    """Run the voice helper, building it first if this version hasn't been built yet."""
    if not voice_possible():
        raise ToolError("Voice needs a Mac with macOS 26 or later and Apple's command line tools (xcode-select --install).")
    exe = VOICE_HELPER if VOICE_HELPER.is_file() else Path.home() / "Library" / "Caches" / "open-model-chat" / ("voice-" + hashlib.sha256(VOICE_SRC.read_bytes()).hexdigest()[:16])
    try:
        with VOICE_LOCK:
            if not exe.is_file():
                exe.parent.mkdir(parents=True, exist_ok=True)
                part = exe.with_name(f"{exe.name}.{os.getpid()}.part")
                r = subprocess.run(["/usr/bin/swiftc", "-parse-as-library", "-O", str(VOICE_SRC), "-o", str(part)], capture_output=True, text=True, timeout=300)
                if r.returncode:
                    raise ToolError("The voice helper couldn't be built: " + r.stderr.strip()[-300:])
                os.replace(part, exe)
        r = subprocess.run([str(exe), *args], capture_output=True, text=True, timeout=timeout)
        out = json.loads(r.stdout)
    except subprocess.TimeoutExpired:
        raise ToolError("That took too long.")
    except (OSError, ValueError):
        raise ToolError("The voice helper stopped working.")
    if out.get("error"):
        raise ToolError(out["error"])
    return out


# ---------------------------------------------------------------- shell commands

def fmt_bytes(n: int) -> str:
    for unit in ("bytes", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "bytes" else f"{n:.1f} {unit}"
        n /= 1024


def clip(text: str) -> str:
    text = text.strip()
    return text if len(text) <= OUT_LIMIT else "...(earlier output cut)...\n" + text[-OUT_LIMIT:]


OLD_KEEP = 2000  # chars of an earlier turn's tool output / file text kept in the history sent to the model


def _shorten(text: str, what: str) -> str:
    if len(text) <= OLD_KEEP:
        return text
    cut = len(text) - 1500
    return (text[:1200] + f"\n...[{cut:,} characters of this {what} left out to keep the chat short; "
            "read the file or run the command again if you need them]...\n" + text[-300:])


def shorten_calls(m: dict) -> dict:
    """Shorten big tool-call arguments (file contents) in an assistant message."""
    if not m.get("tool_calls"):
        return m
    calls = []
    for c in m["tool_calls"]:
        fn = c.get("function") or {}
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except (TypeError, ValueError):
            args = None
        if isinstance(args, dict) and any(isinstance(v, str) and len(v) > OLD_KEEP for v in args.values()):
            args = {k: (_shorten(v, "file text") if isinstance(v, str) else v) for k, v in args.items()}
            c = {**c, "function": {**fn, "arguments": json.dumps(args, ensure_ascii=False)}}
        calls.append(c)
    return {**m, "tool_calls": calls}


def compact_history(history: list) -> list:
    """Shrink big tool results and big tool-call arguments (file contents) in earlier turns.
    The current turn (from the last user message on) is left whole. The result is deterministic,
    so the model server's prompt cache still matches the unchanged start of the chat."""
    last_user = max((i for i, m in enumerate(history) if m.get("role") == "user"), default=0)
    out = []
    for i, m in enumerate(history):
        if i >= last_user:
            out.append(m)
            continue
        if m.get("role") == "tool" and isinstance(m.get("content"), str):
            m = {**m, "content": _shorten(m["content"], "tool output")}
        elif m.get("role") == "assistant":
            m = shorten_calls(m)
        out.append(m)
    return out


# How model servers say that a chat is too long, each in its own words. need: what it takes, have: what fits.
CTX_FULL = [re.compile(r) for r in (
    r"request \((?P<need>\d+) tokens\) exceeds the available context size \((?P<have>\d+) tokens\)",  # llama.cpp
    r"(?P<need>\d+) tokens > (?P<have>\d+) (?:maximum input )?tokens",  # Splash
    r"maximum context length is (?P<have>\d+) tokens.{0,80}?(?P<need>\d+) (?:input )?tokens")]  # vLLM and others


def context_full(error: str):
    """(tokens the chat takes, tokens that fit) if that is what the server's error says, else None."""
    m = next((m for m in (r.search(error) for r in CTX_FULL) if m), None)
    return (int(m["need"]), int(m["have"])) if m else None


APP_NOTE = "[Automatic"  # user-role messages written by this app, not by the user, start with this
GAP_NOTE = ("[Automatic note from the app: earlier parts of this chat were left out to fit the model's memory. "
            "Your working notes keep what matters. Carry on from where you are and don't start over; "
            "read files again if you need their details.]")
STEER_NOTE = "[The user sent this while you were working."


def msgs_size(messages: list) -> int:
    return sum(len(json.dumps(m, ensure_ascii=False)) for m in messages)


def fit_to_context(messages: list, need: int, have: int) -> int:
    """The chat no longer fits the model's memory: shorten old tool output, drop the oldest messages, then drop
    the oldest finished steps of the current job, until about half the memory is free again. Never drops the
    system prompt, the current request or the newest steps. Changes `messages` in place; returns how many
    messages were dropped, or -1 if it still can't fit."""
    per_char = need / max(1, msgs_size(messages))  # tokens per character, measured from the server's own count
    target = int(have * 0.5)

    def text(m):
        return m["content"] if isinstance(m.get("content"), str) else ""

    def est():
        return int(msgs_size(messages) * per_char)

    def cut(i, head, tail):
        c = text(messages[i])
        if len(c) > head + tail + 250:
            messages[i] = {**messages[i], "content": c[:head] + "\n...[left out to fit the model's memory; run the "
                           "command or read the file again in smaller parts if needed]...\n" + c[-tail:]}

    def request():  # index of the message the user is waiting on
        return max((i for i, m in enumerate(messages) if m.get("role") == "user"
                    and not text(m).startswith((APP_NOTE, STEER_NOTE))), default=0)

    messages[:] = [m for m in messages if text(m) != GAP_NOTE]
    tools = [i for i, m in enumerate(messages) if m.get("role") == "tool"]
    for i in tools[:-2]:
        cut(i, 450, 150)
    replies = [i for i, m in enumerate(messages) if m.get("role") == "assistant"]
    for i in replies[:-1]:
        messages[i] = shorten_calls(messages[i])
    dropped = 0
    while est() > target and request() > 1:  # whole older messages
        del messages[1]
        dropped += 1
    while est() > target:  # oldest finished steps of the current job: a reply and its tool results
        replies = [i for i, m in enumerate(messages) if m.get("role") == "assistant" and i > request()]
        if len(replies) <= 2:
            break
        i = replies[0]
        del messages[i]
        dropped += 1
        while i < len(messages) and (messages[i].get("role") in ("tool", "system") or text(messages[i]).startswith(APP_NOTE)):
            del messages[i]
            dropped += 1
    if est() > target:  # what is left is big by itself
        room = max(700, int(target / per_char * 0.4))
        for i, m in enumerate(messages):
            if m.get("role") == "tool":
                cut(i, int(room * 0.7), int(room * 0.3))
            elif m.get("role") == "assistant":
                messages[i] = shorten_calls(m)
                cut(i, 500, 2500)
    if dropped:
        messages.insert(request() + 1 if request() < len(messages) - 1 else max(1, request()), {"role": "user", "content": GAP_NOTE})
    return dropped if est() <= have * 0.85 else -1


# ---------------------------------------------------------------- running replies

RUNS = {}                    # run id -> Run
RUNS_LOCK = threading.Lock()
STEER_MAX = 200_000
CUR = threading.local()      # CUR.run is the reply the current thread is working on


class Run:
    """One reply in progress. It works in its own thread and keeps its events, so the page can be refreshed,
    closed and opened again without losing anything. Pages that connect get everything so far, then the rest live."""
    KEEP = {"message", "tool", "injected", "error", "notes", "done"}
    NEW_STEP = {"message", "tool", "step", "interrupted"}

    def __init__(self, run_id, detach=False):
        self.id, self.detach = run_id, detach
        self.lock = threading.RLock()
        self.log, self.tail, self.subs = [], [], []   # finished events, the live step, connected pages
        self.waiting, self.open = [], True            # messages sent while it runs ("steering")
        self.cancelled, self.done = threading.Event(), False
        self.sock = self.proc = None
        self.ended = 0.0

    def emit(self, kind, **data):
        if self.cancelled.is_set() and kind != "done":
            raise ClientGone()
        ev = {"type": kind, **data}
        with self.lock:
            if kind in self.NEW_STEP:
                self.tail = []
            elif kind == "status":
                self.tail = [e for e in self.tail if e["type"] not in ("status", "approve")]
            if kind in self.KEEP:
                self.log.append(ev)
            elif kind in ("content", "reasoning"):
                if self.tail and self.tail[-1]["type"] == kind:
                    self.tail[-1]["parts"].append(data["text"])
                else:
                    self.tail.append({"type": kind, "parts": [data["text"]]})
            elif kind != "ping":
                self.tail.append(ev)
            if kind == "done":
                self.done, self.open, self.ended = True, False, time.time()
            for q in self.subs:
                q.put(ev)

    def subscribe(self):
        q = queue.Queue()
        with self.lock:
            for e in self.log + ([] if self.done else self.tail):
                q.put({"type": e["type"], "text": "".join(e["parts"])} if "parts" in e else e)
            if not self.done:
                self.subs.append(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.subs:
                self.subs.remove(q)
            if self.subs or self.done:
                return
        if not self.detach:
            self.stop()
        elif CFG["password"]:  # a guest who left shouldn't keep the owner's computer busy
            t = threading.Timer(SHARED_GRACE, lambda: None if self.subs or self.done else self.stop())
            t.daemon = True
            t.start()

    def stop(self):
        self.cancelled.set()
        self.hang_up()
        proc = self.proc
        if proc and proc.poll() is None:
            kill_tree(proc)

    def hang_up(self):
        """Close the connection to the model server, which stops it even while it is still reading the prompt."""
        try:
            if self.sock:
                self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def connected(self, sock):
        self.sock = sock
        if self.interrupted():
            self.hang_up()

    def interrupted(self):
        return self.cancelled.is_set() or bool(self.waiting)

    def steer(self, item) -> bool:
        with self.lock:
            if not self.open or self.cancelled.is_set():
                return False
            self.waiting.append(item)
        self.hang_up()
        return True

    def take_steered(self, close=False) -> list:
        """Pop the waiting messages. With close=True and nothing waiting, the run stops accepting new ones."""
        with self.lock:
            items, self.waiting = self.waiting, []
            if close and not items:
                self.open = False
            return items

    def approved(self, name, args, doing="Running command") -> bool:
        """Ask the page for Allow / Deny and wait for the click."""
        aid = uuid.uuid4().hex
        PENDING[aid] = {"event": threading.Event(), "allow": False}
        try:
            self.emit("approve", id=aid, name=name, args=args if isinstance(args, dict) else {})
            for _ in range(APPROVAL_WAIT_LONG if self.detach and not CFG["password"] else APPROVAL_WAIT):
                if PENDING[aid]["event"].wait(1):
                    self.emit("status", text=doing if PENDING[aid]["allow"] else "")
                    return PENDING[aid]["allow"]
                if self.cancelled.is_set():
                    raise ClientGone()
            self.emit("status", text="")
            return False
        finally:
            PENDING.pop(aid, None)


def start_run(run_id, detach, work):
    run = Run(run_id or uuid.uuid4().hex, detach)
    with RUNS_LOCK:
        if run.id in RUNS:
            raise ValueError("that reply is already running")
        old = sorted((r for r in RUNS.values() if r.done), key=lambda r: r.ended)
        for r in old[:max(0, len(old) - KEEP_RUNS + 1)]:
            RUNS.pop(r.id, None)
        RUNS[run.id] = run

    def body():
        CUR.run = run
        try:
            work(run)
        except ClientGone:
            pass
        except Exception as e:
            if not run.cancelled.is_set():
                run.emit("error", text=f"{type(e).__name__}: {e}")
        finally:
            if not run.done:
                run.emit("done")
    threading.Thread(target=body, daemon=True).start()
    return run


NOTES_DIR = ".chat-notes"
NOTES_MAX = 12_000


def notes_path(chat_id: str):
    if not chat_id or not re.fullmatch(r"[A-Za-z0-9-]{8,64}", chat_id):
        return None
    return Path(CFG["workspace"]) / NOTES_DIR / f"{chat_id}.md"


def read_notes(chat_id: str) -> str:
    p = notes_path(chat_id)
    try:
        return p.read_text("utf-8") if p and p.is_file() else ""
    except OSError:
        return ""


def save_notes(chat_id: str, text) -> str:
    p = notes_path(chat_id)
    if not p:
        raise ToolError("notes are not available in this chat (no chat id)")
    text = str(text or "").strip()
    if len(text) > NOTES_MAX:
        raise ToolError(f"notes are too long ({len(text):,} characters, max {NOTES_MAX:,}); keep only what matters")
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text + "\n", "utf-8")
    return f"notes saved ({len(text.splitlines())} lines)"


def with_notes(messages: list, chat_id: str, steps: int = 0) -> list:
    """Messages to send: the chat plus, at the end, a reminder holding this chat's notes (never stored).
    With no notes yet, after a couple of tool steps it asks the model to start them."""
    notes = read_notes(chat_id).strip()
    if not notes:
        if steps >= 2 and notes_path(chat_id):
            return messages + [{"role": "user", "content":
                "[Automatic reminder from the app, not a message from the user.] This is a multi-step task and you have "
                "no notes yet. Call update_notes now with: the goal, a checklist plan ([x] done / [ ] to do), the facts you "
                "have verified with tools so far, and the next step. Then continue the task."}]
        return messages
    return messages + [{"role": "user", "content":
        "[Automatic reminder from the app, not a message from the user. Your saved notes for this chat:]\n"
        + notes + "\n[End of notes. Continue the task; update the notes with update_notes when something changes.]"}]


def read_log(path: Path) -> str:
    try:
        return path.read_bytes()[-200_000:].decode("utf-8", "replace")
    except OSError:
        return ""


kill_tree = osbits.kill_tree


def get_proc(pid):
    pr = PROCS.get(str(pid or "").strip())
    if not pr:
        raise ToolError(f"no background command with id {pid!r}; ids: {', '.join(PROCS) or 'none'}")
    return pr


def run_command(args: dict) -> str:
    cmd = args.get("command")
    if not isinstance(cmd, str) or not cmd.strip():
        raise ToolError("command is required")
    cwd = safe_path(args.get("cwd") or ".")
    if not cwd.is_dir():
        raise ToolError(f"{show(cwd)} is not a folder")
    env = {**os.environ, "NO_COLOR": "1", "FORCE_COLOR": "0"}
    env.pop("NoDefaultCurrentDirectoryInExePath", None)  # only for our own programs, see osbits.py
    line = osbits.shell(cmd)
    if args.get("background") in (True, "true", "True", 1):
        LOG_DIR.mkdir(exist_ok=True)
        pid = uuid.uuid4().hex[:6]
        log = LOG_DIR / f"{pid}.log"
        with open(log, "wb") as f:
            proc = subprocess.Popen(line, cwd=cwd, stdin=subprocess.DEVNULL, stdout=f,
                                    stderr=subprocess.STDOUT, env=env, **osbits.APART)
        PROCS[pid] = {"proc": proc, "log": log, "command": cmd}
        for _ in range(16):  # give servers a few seconds to print their URL
            time.sleep(0.5)
            if proc.poll() is not None or "http" in read_log(log):
                break
        state = "still running" if proc.poll() is None else f"exited with code {proc.returncode}"
        return f"started in background, id {pid} ({state}). Output so far:\n{clip(read_log(log)) or '(none yet)'}"
    proc = subprocess.Popen(line, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, env=env, **osbits.APART)
    run = getattr(CUR, "run", None)
    if run:
        run.proc = proc
        if run.cancelled.is_set():
            kill_tree(proc)
    try:
        out, _ = proc.communicate(timeout=CMD_TIMEOUT)
    except subprocess.TimeoutExpired:
        kill_tree(proc, now=True)
        out, _ = proc.communicate()
        raise ToolError(f"timed out after {CMD_TIMEOUT}s and was stopped. Use background=true for servers.\n"
                        + clip(out.decode("utf-8", "replace")))
    text = clip(out.decode("utf-8", "replace")) or "(no output)"
    if proc.returncode:
        raise ToolError(f"exit code {proc.returncode}\n{text}")
    return f"exit code 0\n{text}"


IMAGE_LOCK = threading.Lock()      # held while a picture is made; the model waits, as both may not fit in memory
IMAGE_TIMEOUT = 15 * 60
IMAGE_SIZES = {"square": (1024, 1024), "wide": (1344, 768), "tall": (768, 1344)}


def wait_for_model(on_event, should_stop):
    """A picture is being made or another model is starting: hold the message until that's done."""
    if IMAGE_LOCK.locked():
        name = SWITCH.starting if SWITCH else ""
        on_event("status", f"Waiting for {name} to start…" if name else "Waiting for a picture to be finished…")
        while IMAGE_LOCK.locked():
            if should_stop():
                raise Interrupted()
            time.sleep(0.5)


def free_model_memory():
    """Ask the model server to let go of its memory (Splash can; it loads again by itself). Others keep theirs."""
    root = CFG["base_url"].rstrip("/")
    root = root[:-3] if root.endswith("/v1") else root
    headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {CFG['api_key']}"} if CFG["api_key"] else {})}
    for _ in range(60):
        try:
            with urllib.request.urlopen(urllib.request.Request(root + "/v1/memory/release", b"{}", headers), timeout=60):
                return
        except urllib.error.HTTPError as e:
            if e.code not in (409, 503):
                return  # a server without this feature
        except OSError:
            return
        run = getattr(CUR, "run", None)
        if run and run.cancelled.is_set():
            raise ClientGone()
        time.sleep(1)  # it is answering another chat
    raise ToolError("the model is busy with another chat, so its memory could not be freed for the picture. Try again later.")


def make_image(args: dict) -> str:
    prompt = str(args.get("prompt") or "").strip()
    if not prompt or len(prompt) > 4000:
        raise ToolError("prompt is required, up to 4,000 characters")
    w, h = IMAGE_SIZES.get(str(args.get("shape") or "square"), IMAGE_SIZES["square"])
    slug = re.sub(r"[^a-z0-9]+", "-", str(args.get("name") or " ".join(prompt.split()[:5])).lower()).strip("-")[:40] or "picture"
    folder = safe_path("images")
    folder.mkdir(exist_ok=True)
    out, n = folder / f"{slug}.png", 2
    while out.exists():
        out, n = folder / f"{slug}-{n}.png", n + 1
    run = getattr(CUR, "run", None)
    say = (lambda t: run.emit("status", text=t)) if run else (lambda t: None)
    say("Waiting to make a picture…")
    with IMAGE_LOCK:
        free_model_memory()
        say("Making a picture…")
        proc = subprocess.Popen([CFG["image_command"], prompt, str(w), str(h), str(out)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, **osbits.APART)
        timer = threading.Timer(IMAGE_TIMEOUT, kill_tree, (proc, True))
        timer.daemon = True
        timer.start()
        tail = ""
        try:
            if run:
                run.proc = proc
                if run.cancelled.is_set():
                    kill_tree(proc)
            while chunk := os.read(proc.stdout.fileno(), 4096):
                tail = (tail + chunk.decode("utf-8", "replace"))[-3000:]
                step = re.findall(r"\b(\d+)/(\d+)\b", tail)
                if step:
                    say(f"Making a picture… step {step[-1][0]} of {step[-1][1]}")
            proc.wait()
        finally:
            timer.cancel()
            if proc.poll() is None:
                kill_tree(proc)
    if run and run.cancelled.is_set():
        out.unlink(missing_ok=True)
        raise ClientGone()
    if proc.returncode or not out.is_file():
        lines = [x.strip() for x in re.split(r"[\r\n]+", tail) if x.strip()]
        raise ToolError("the picture could not be made. " + (lines[-1][:400] if lines else f"exit code {proc.returncode}"))
    return f"Saved images/{out.name} ({w}x{h}). The user can see it in the chat."


@atexit.register
def _stop_background():
    for pr in PROCS.values():
        if pr["proc"].poll() is None:
            kill_tree(pr["proc"])


# ---------------------------------------------------------------- model backend

def _tracked(base):
    class Conn(base):
        def connect(self):
            super().connect()
            run = getattr(CUR, "run", None)
            if run:
                run.connected(self.sock)
    return Conn


class _HTTP(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_tracked(http.client.HTTPConnection), req)


class _HTTPS(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_tracked(http.client.HTTPSConnection), req)


OPENER = urllib.request.build_opener(_HTTP, _HTTPS)


def backend_request(path: str, body=None, timeout=1800):
    headers = {"Content-Type": "application/json"}
    if CFG["api_key"]:
        headers["Authorization"] = f"Bearer {CFG['api_key']}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(CFG["base_url"].rstrip("/") + path, data=data, headers=headers)
    return OPENER.open(req, timeout=timeout)


class Switcher:
    """Choose between models that don't fit in memory together, with a program of your own:
    PROGRAM list -> [{"id", "name", "hint"}], PROGRAM current -> id, PROGRAM use ID -> ends with 0 when it's ready, or says what went wrong."""

    def __init__(self, program):
        self.program, self.lock, self.at, self.known, self.now = program, threading.Lock(), 0.0, [], ""
        self.starting, self.error = "", ""

    def ask(self, *args, timeout=15):
        r = subprocess.run([self.program, *args], capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        if r.returncode:
            raise ToolError((r.stdout.strip() or r.stderr.strip() or "The model didn't start.")[-300:])
        return r.stdout.strip()

    def look(self):
        with self.lock:
            if time.time() - self.at > 15 and not self.starting:
                try:
                    self.known = [{k: str(m.get(k) or "")[:200] for k in ("id", "name", "hint")} for m in json.loads(self.ask("list")) if m.get("id")]
                    self.now = self.ask("current")
                except (ToolError, ValueError, OSError, AttributeError, subprocess.SubprocessError):
                    pass
                self.at = time.time()
            return {"choices": self.known, "choice": self.now, "starting": self.starting, "switch_error": self.error}

    def use(self, mid):
        pick = next((m for m in self.look()["choices"] if m["id"] == mid), None)
        if not pick:
            raise ToolError("That model is no longer there.")
        if any(not r.done for r in list(RUNS.values())):
            raise ToolError("A reply is still being written. Wait for it to finish, or stop it, then switch.")
        if not IMAGE_LOCK.acquire(blocking=False):  # also makes new messages wait until the model is ready
            raise ToolError(f"{self.starting} is still starting." if self.starting else "A picture is being made. Wait for it to finish, then switch.")
        self.starting, self.error = pick["name"] or mid, ""
        threading.Thread(target=self._use, args=(pick,), daemon=True).start()

    def _use(self, pick):
        try:
            self.ask("use", pick["id"], timeout=300)
        except (ToolError, OSError) as e:
            self.error = str(e)
        except subprocess.SubprocessError:
            self.error = f"{pick['name']} took too long to start."
        finally:
            self.at = _N_CTX["at"] = _SEES["at"] = 0  # look again at what's running and how much it can remember
            self.starting = ""
            IMAGE_LOCK.release()


class BuiltIn(Switcher):
    """The same menu, for the models in the models folder and the engine inside the app (engine.py)."""

    def __init__(self, eng):
        super().__init__("")
        self.engine = eng

    def ask(self, *args, timeout=15):
        try:
            if args[0] == "list":
                return json.dumps(self.engine.models())
            if args[0] == "current":
                return self.engine.running()
            self.engine.use(args[1])
            CFG.update(base_url=self.engine.url, api_key=self.engine.key, model="")
            return ""
        except engine.EngineError as e:
            raise ToolError(str(e))

    def look(self):
        d = super().look()
        if not self.starting:
            d["choice"] = self.now = self.engine.running()  # costs nothing, so always right
        full = {m["id"]: m for m in self.engine.models()} if d["choices"] else {}
        d["choices"] = [{**c, "folder": full[c["id"]]["folder"], "file": full[c["id"]]["file"], "size": full[c["id"]]["size"], "eyes": bool(full[c["id"]]["eyes"])} for c in d["choices"] if c["id"] in full]
        return {**d, "switch_error": self.error or self.engine.crashed, "engine": True}

    def busy(self):
        return bool(self.starting or self.engine.running())

    def delete(self, mid):
        """Delete a model's files for good. Only files this app lists as a model, in the models folder."""
        m = next((m for m in self.engine.models() if m["id"] == mid), None)
        if not m:
            raise ToolError("That model is no longer there.")
        if self.starting:
            raise ToolError(f"{self.starting} is still starting. Wait for that first.")
        if self.engine.running() == mid:
            if any(not r.done for r in list(RUNS.values())):
                raise ToolError("This model is writing a reply. Wait for it to finish, or stop it, then delete the model.")
            self.engine.forget()
        try:
            self.engine.delete(m)
        except OSError as e:
            raise ToolError(f"It couldn't be deleted ({e.strerror}).")
        finally:
            self.at = _N_CTX["at"] = _SEES["at"] = 0
        return m["folder"]

    def resume(self):
        """Open the model that was used last time."""
        if any(m["id"] == self.engine.last for m in self.engine.models()):
            try:
                self.use(self.engine.last)
            except ToolError:
                pass

    def arrived(self, job):
        """A download has finished: if nothing else can answer yet, start with it."""
        self.at = 0
        m = next((m for m in self.engine.models() if m["folder"] == job["folder"]), None)
        if not m or self.busy():
            return
        try:
            if list_models():
                return
        except Exception:
            pass
        try:
            self.use(m["id"])
        except ToolError:
            pass


RELEASES = os.environ.get("OMC_RELEASES", "https://api.github.com/repos/vipul080/open-model-chat/releases/latest")
_NEWEST = {"at": 0.0, "version": ""}


def newest_version():
    """The version on the download page, asked at most every six hours. "" when it isn't known."""
    if time.time() - _NEWEST["at"] > 6 * 3600:
        _NEWEST["at"] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(RELEASES, headers={"User-Agent": "open-model-chat", "Accept": "application/vnd.github+json"}), timeout=10) as r:
                m = re.fullmatch(r"v?(\d{1,4}(?:\.\d{1,4}){1,3})", str(json.load(r).get("tag_name")))
            _NEWEST["version"] = m[1] if m else ""
        except (OSError, ValueError, AttributeError):
            _NEWEST["at"] = time.time() - 5 * 3600  # try again in an hour
    return _NEWEST["version"]


SWITCH = None
APP_DIR = None     # the downloadable app's own folder, for its settings
SEEN = {"at": time.time(), "paths": set()}  # when a page last asked for something, and what pages have asked for


def freedom(full=None):
    """Full computer access, switched on or off in Settings. Only in the downloadable app, and only by the person: the model has no tool for it."""
    file = APP_DIR / "freedom.json"
    if full is None:
        try:
            full = json.loads(file.read_text("utf-8")).get("full_access") is True
        except (OSError, ValueError, AttributeError):
            full = False
    else:
        APP_DIR.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps({"full_access": full}), "utf-8")
    CFG["full_access"] = full


def list_models():
    with backend_request("/models", timeout=5) as r:
        data = json.load(r)
    return [m.get("id") for m in data.get("data", []) if m.get("id")]


class Interrupted(Exception):
    """The user sent a message while the model was generating; this step is dropped and redone with it."""


# What the page says while the model writes a tool call, and while the tool runs.
WRITING = {"write_file": "Writing", "append_file": "Adding to", "edit_file": "Editing", "update_notes": "Updating its notes",
           "run_command": "Writing a command", "make_image": "Describing a picture", "github_save": "Getting ready to save to GitHub", "github_post": "Writing for GitHub"}
DOING = {"list_folder": "Looking in", "read_file": "Opening", "search_files": "Searching files", "run_command": "Running",
         "command_output": "Checking a command", "stop_command": "Stopping a command", "write_file": "Saving", "append_file": "Saving",
         "edit_file": "Saving", "look_at_picture": "Looking at", "make_image": "Getting ready to make a picture",
         "github_look": "Looking on GitHub", "github_get": "Getting the code from GitHub", "github_save": "Checking what would be sent", "github_post": "Checking what would be sent"}


def writing_status(name, raw):
    """'Writing index.html (120 lines)' from a tool call that is still being written."""
    label = WRITING.get(name, "Choosing the next step")
    if label in ("Writing", "Adding to", "Editing"):
        path = re.search(r'"path"\s*:\s*"((?:[^"\\]|\\.)+)"', raw[:2000])
        label += " " + (path.group(1).replace("\\", "/").rstrip("/").split("/")[-1][:60] if path else "a file")
        lines = raw.count("\\n")
        label += f" ({lines} lines)" if lines > 1 else ""
    return label


def doing_status(name, args):
    label = DOING.get(name, "Working")
    what = args.get("command") if name == "run_command" else args.get("path") if label in ("Looking in", "Looking at", "Opening", "Saving") else ""
    what = " ".join(str(what or "").split())
    if label in ("Opening", "Saving", "Looking in", "Looking at"):
        what = what.rstrip("/").split("/")[-1] or "the folder"
    return f"{label} {what[:60]}{'…' if len(what) > 60 else ''}".strip()


def call_model(model, messages, effort, use_tools, on_event, should_stop=lambda: False, options=None):
    """Stream one model turn. Calls on_event('content'|'reasoning', text). Returns (message, reasoning, usage).
    If should_stop() becomes true, closes the stream (which stops generation) and raises Interrupted."""
    try:
        return _call_model(model, messages, effort, use_tools, on_event, should_stop, options or {})
    except (OSError, http.client.HTTPException, ValueError):
        if should_stop():  # the connection was closed on purpose
            raise Interrupted()
        raise


def _call_model(model, messages, effort, use_tools, on_event, should_stop, options):
    if any("pictures" in m for m in messages):
        messages = pictures.expand(messages, can_see(model), load_picture)
    body = {**options, "model": model, "messages": messages, "stream": True, "stream_options": {"include_usage": True}}
    if use_tools:
        body["tools"] = active_tools(model)
    if effort and effort != "default":
        body["reasoning_effort"] = effort
    resp, waited = None, 0.0
    wait_for_model(on_event, should_stop)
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
                raise_backend_error(e.code, e.read().decode("utf-8", "replace"))

    content, reasoning, calls, usage, cut_off = [], [], {}, None, False
    timings, first, last, complete = {}, 0.0, 0.0, False
    told, told_at = "", 0.0
    with resp as r:
        for raw in r:
            if should_stop():
                raise Interrupted()
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                complete = True
                break
            obj = json.loads(data)
            if "error" in obj:
                err = obj["error"]
                raise_backend_error(500, err.get("message", "model error") if isinstance(err, dict) else str(err))
            if obj.get("usage"):
                usage = obj["usage"]
            if isinstance(obj.get("timings"), dict):  # llama.cpp measures its own speed
                timings = obj["timings"]
            if obj.get("choices"):
                last = time.time()
                first = first or last
            for ch in obj.get("choices") or []:
                d = ch.get("delta") or {}
                cut_off = cut_off or ch.get("finish_reason") == "length"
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
                    if time.time() - told_at > 0.7:
                        now = writing_status(cur["function"]["name"], cur["function"]["arguments"])
                        told_at = time.time()
                        if now != told:
                            told = now
                            on_event("status", now)
    if not complete and should_stop():
        raise Interrupted()
    made = (usage or {}).get("completion_tokens") or 0
    tps = timings.get("predicted_per_second") or (made / (last - first) if made > 1 and last > first else 0)
    if usage and tps:
        usage = {**usage, "tps": round(tps, 1)}
    msg = {"role": "assistant", "content": "".join(content)}
    if calls:
        msg["tool_calls"] = []
        for k in sorted(calls):
            c = calls[k]
            c["id"] = c["id"] or f"call_{k}_{len(messages)}"
            msg["tool_calls"].append(c)
            if cut_off:
                try:
                    json.loads(c["function"]["arguments"] or "{}")
                except ValueError:
                    raise BadToolCall("cut off in the middle of a tool call")
    return msg, "".join(reasoning), {**(usage or {}), "cut_off": True} if cut_off else usage


# ---------------------------------------------------------------- writing a reply

INSTRUCTIONS_MAX = 20_000
LOG_LOCK = threading.Lock()


def log_chat(chat_id, who, text):
    """Add one entry to this chat's file in the --chat-log folder."""
    if not CFG["chat_log"] or not str(text or "").strip():
        return
    cid = re.sub(r"[^A-Za-z0-9_-]", "", str(chat_id))[:64] or "chat"
    text = re.sub(r"(?m)^(\\*### )", r"\\\1", text)  # a message can't pass for an entry of its own
    try:
        with LOG_LOCK:
            old = sorted(CFG["chat_log"].glob(f"????-??-??_{cid}.md"))
            p = old[0] if old else CFG["chat_log"] / f"{time.strftime('%Y-%m-%d')}_{cid}.md"
            fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0), 0o600)
            with os.fdopen(fd, "a", encoding="utf-8", errors="replace") as f:
                f.write(f"### {who}, {time.strftime('%d %b %Y %H:%M')}\n\n{text.strip()}\n\n")
    except OSError as e:
        print(f"chat log: {e}", file=sys.stderr, flush=True)


def logged_emit(emit, chat_id):
    """Like emit, but also writes what was said and done to the chat log."""
    def both(kind, **data):
        emit(kind, **data)
        if kind == "message":
            log_chat(chat_id, "AI", (data.get("message") or {}).get("content"))
        elif kind == "tool":
            a = data.get("args") or {}
            log_chat(chat_id, "AI used a tool", " ".join(str(x) for x in (data.get("name"), a.get("path") or a.get("query") or a.get("command") or "") if x)[:500]
                     + ("" if data.get("ok") else " (failed)"))
    return both


def answer(run, req):
    """Write one reply: ask the model, run the tools it calls, and repeat until it has nothing more to do."""
    emit = run.emit
    history, model, effort = req["messages"], "" if SWITCH and not (isinstance(SWITCH, BuiltIn) and not SWITCH.busy()) else req.get("model") or CFG["model"], req.get("effort") or "default"
    use_tools, auto_run, chat_id = req.get("tools", True), bool(req.get("auto_run", False)), str(req.get("chat_id") or "")
    if CFG["chat_log"]:
        if req.get("log_notice") is not True:  # a page from before the log was turned on hasn't shown the notice
            emit("error", text="This app now keeps a copy of chats that its owner can read. Refresh the page to see the notice, then send your message again. This message was not saved or answered.")
            return emit("done")
        newest = history[-1] if history and isinstance(history[-1], dict) else {}
        said = newest.get("content") if newest.get("role") == "user" else ""
        log_chat(chat_id, "Guest" if CFG["password"] else "User", said if isinstance(said, str) else json.dumps(said, ensure_ascii=False)[:20_000])
        emit = logged_emit(emit, chat_id)
    options = {k: float(req[k]) for k in ("temperature", "top_p") if isinstance(req.get(k), (int, float)) and 0 <= req[k] <= 2}
    own = str(req.get("instructions") or "").strip()[:INSTRUCTIONS_MAX]
    own = f"\n\nThe user's own instructions for you:\n{own}" if own else ""
    rules = system_prompt() + (IMAGE_RULE if CFG["image_command"] else "") + (github.RULE if GITHUB and GITHUB.ready() else "") if use_tools else NO_TOOLS
    messages = [{"role": "system", "content": rules + own}] + compact_history(history)

    def inject(items):
        for it in items:
            umsg = {"role": "user", "content": STEER_NOTE + " Take it into account, "
                    "then carry on or change course as they ask:]\n" + it["content"], **({"pictures": it["pictures"]} if it.get("pictures") else {})}
            messages.append(umsg)
            log_chat(chat_id, "Guest" if CFG["password"] else "User", it["content"])
            emit("injected", id=it["id"], message=umsg)
    try:
        if not model:
            try:
                wait_for_model(lambda k, t: emit(k, text=t), run.cancelled.is_set)
            except Interrupted:
                raise ClientGone()
            models = list_models()
            model = models[0] if models else ""
        if use_tools and can_see(model):
            messages[0]["content"] = rules + EYES_RULE + own
        bad_calls = ctx_fixes = silent = 0  # failures in a row; any good step resets them
        tool_steps = 0
        for _ in (range(CFG["max_steps"]) if CFG["max_steps"] > 0 else itertools.count()):
            inject(run.take_steered())
            emit("step")
            emit("status", text="Going over the results" if messages[-1].get("role") == "tool" else "Reading your message")
            try:
                asst, reasoning, usage = call_model(model, with_notes(messages, chat_id, tool_steps) if use_tools else messages,
                                                   effort, use_tools, lambda k, t: emit(k, text=t),
                                                   should_stop=run.interrupted, options=options)
            except Interrupted:
                if run.cancelled.is_set():
                    raise ClientGone()
                emit("interrupted")  # drop the half-finished step; the loop injects the new message and retries
                continue
            except BadToolCall:
                bad_calls += 1
                if bad_calls > 3:
                    emit("error", text="The model's file action broke 4 times in a row, so it was stopped. "
                         "Ask it to write big files in smaller parts.")
                    break
                n_ctx = context_size()
                used = msgs_size(messages) // 3  # rough token estimate
                if n_ctx and used > 0.5 * n_ctx:
                    fit_to_context(messages, used, n_ctx)
                emit("status", text="Model sent a broken file action, retrying…")
                messages.append({"role": "system", "content":
                    "Your previous tool call was cut off and could not be parsed. Try again: keep each tool call "
                    "short. For long files use write_file for the first ~150 lines, then append_file for the rest."})
                continue
            except RuntimeError as e:
                full = context_full(str(e))
                if not full or ctx_fixes >= 3:
                    raise
                ctx_fixes += 1
                if fit_to_context(messages, *full) < 0:
                    emit("error", text="Even the newest message is too big for the model's memory. "
                         "Start a New chat, or ask for smaller pieces of work.")
                    break
                emit("status", text="Chat was too long for the model's memory: left out older parts and retrying…")
                continue
            bad_calls = ctx_fixes = 0
            n_ctx = context_size()
            shown = msgs_size([asst])  # thinking isn't sent back to the model, so it doesn't count
            total = (usage or {}).get("prompt_tokens", 0) + int((usage or {}).get("completion_tokens", 0) * shown / (shown + len(reasoning)))

            def make_room(limit=0.8):
                """Free some memory before the chat fills it, so long jobs can go on without a limit."""
                need = int(total * msgs_size(messages) / max(1, size))
                if n_ctx and need > limit * n_ctx:
                    emit("status", text="Making room in the model's memory…")
                    fit_to_context(messages, need, n_ctx)

            cut_off = bool(usage and usage.pop("cut_off", False))
            if cut_off and not asst.get("tool_calls"):  # memory filled up mid-reply: make room, let it finish
                body = asst["content"].strip()
                silent = 0 if body else silent + 1
                if silent > 2 or (len(body) > 4000 and body.count(body[-60:]) > 30):
                    if body:
                        emit("message", message=asst, reasoning=reasoning, usage=usage)
                    emit("error", text="The model got stuck repeating itself or thinking without answering, so it was stopped.")
                    break
                size = msgs_size(messages + ([asst] if body else []))
                if body:
                    messages.append(asst)
                    emit("message", message=asst, reasoning=reasoning, usage=usage)
                messages.append({"role": "user", "content": APP_NOTE + " message from the app: your reply was cut off because "
                                 "the memory was full. " + ("Continue exactly where it stopped, without repeating anything.]"
                                 if body else "Answer now, with much less thinking.]")})
                make_room(0.5)
                continue
            silent = 0
            calls = asst.get("tool_calls") or []
            messages.append(asst)
            size = msgs_size(messages)
            emit("message", message=asst, reasoning=reasoning, usage=usage)
            if not calls:
                late = run.take_steered(close=True)
                if not late:
                    break
                inject(late)  # the user wrote while the model was finishing: answer that too
                continue
            tool_steps += 1
            for c in calls:
                fn = c.get("function", {})
                name = fn.get("name", "")
                args, change, seen = {}, None, None
                try:
                    raw = fn.get("arguments") or "{}"
                    args = json.loads(raw) if isinstance(raw, str) else raw
                    if name in COMMAND_TOOLS and not (auto_run and CFG["commands"]) and CFG["commands"] \
                            and not run.approved(name, args):
                        raise ToolError("the user declined to run this command")
                    emit("status", text=doing_status(name, args if isinstance(args, dict) else {}))
                    if name == "update_notes":
                        result, ok = save_notes(chat_id, args.get("notes")), True
                        emit("notes", text=read_notes(chat_id))
                    elif name == "look_at_picture":
                        (result, seen), ok = look_at_picture(args), True
                    elif name in github.ASKS:
                        result, ok = github_send(run, name, args), True
                    else:
                        (result, change), ok = run_tracked(name, args), True
                except ToolError as e:
                    result, ok = f"Error: {e}", False
                except Exception as e:
                    result, ok = f"Error: {type(e).__name__}: {e}", False
                tmsg = {"role": "tool", "tool_call_id": c.get("id", ""), "content": result, **({"pictures": [seen]} if seen else {})}
                messages.append(tmsg)
                emit("tool", name=name, args=args if isinstance(args, dict) else {}, result=result, ok=ok, message=tmsg,
                     **({"change": change} if change else {}))
            make_room()
        else:
            emit("error", text=f"Stopped after {CFG['max_steps']} tool steps. Say \"continue\" to let it keep going "
                 "(or start the app with --max-steps 0 for no limit).")
        emit("done")
    except ClientGone:
        return  # Stop pressed, or nobody is watching any more
    except Exception as e:
        text = (("Model server not reachable." if CFG["password"] else
                 f"Model server not reachable at {CFG['base_url']} ({e}). Is it running?")
                if isinstance(e, urllib.error.URLError) and not isinstance(e, urllib.error.HTTPError)
                else f"{type(e).__name__}: {e}")
        try:
            emit("error", text=text)
            emit("done")
        except ClientGone:
            pass


# ---------------------------------------------------------------- HTTP server

MEDIA = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
         ".svg": "image/svg+xml", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
         ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".pdf": "application/pdf"}


def browse_path(rel) -> Path:
    """A path the Files panel may show: always inside the workspace (also with --full-access), nothing hidden."""
    ws = CFG["workspace"]
    if re.fullmatch(re.escape(pictures.FOLDER) + r"/[0-9a-f]{24}\.(png|jpg|gif)", str(rel)) and not (ws / rel).is_symlink():
        return ws / rel  # what the model looked at
    full = (ws / str(rel or ".")).resolve()
    if full != ws and ws not in full.parents:
        raise ToolError("outside the workspace")
    if any(part.startswith(".") for part in full.relative_to(ws).parts):
        raise ToolError("hidden file")
    return full


def file_version(p: Path) -> str:
    st = p.stat()
    return f"{st.st_mtime_ns}-{st.st_size}"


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
        # With a password set (sharing over a tunnel), any host is allowed but every request must log in.
        port = CFG["port"]
        raw_host = self.headers.get("Host") or ""
        origin = self.headers.get("Origin")
        if CFG["password"]:
            auth = self.headers.get("Authorization") or ""
            ok = False
            if auth.startswith("Basic "):
                try:
                    _, _, pw = base64.b64decode(auth[6:]).decode("utf-8", "replace").partition(":")
                    ok = hmac.compare_digest(pw.encode(), CFG["password"].encode())
                except Exception:
                    ok = False
            if not ok:
                time.sleep(0.5)  # slow down password guessing
                self.send_response(401)
                self.send_header("WWW-Authenticate", 'Basic realm="Open Model Chat", charset="UTF-8"')
                self.send_header("Content-Length", "0")
                self.end_headers()
                return False
            if origin and origin not in (f"https://{raw_host}", f"http://{raw_host}"):
                self._send(403, "text/plain", b"forbidden origin")
                return False
            return True
        host = raw_host.rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost"):
            self._send(403, "text/plain", b"forbidden")
            return False
        allowed = {f"http://127.0.0.1:{port}", f"http://localhost:{port}", "http://127.0.0.1:5173", "http://localhost:5173"}
        if origin and origin not in allowed:
            self._send(403, "text/plain", b"forbidden origin")
            return False
        return True

    def _other_site(self) -> bool:
        """Another website (or a sandboxed preview) is asking for something from the API: refuse."""
        if self.path.startswith("/api/") and self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"):
            self._send(403, "text/plain", b"forbidden")
            return True
        return False

    def _picture(self):
        try:
            n = int(self.headers.get("Content-Length", ""))
            if not 0 < n <= pictures.MOST:
                raise ValueError
            return self._json({"path": f"{pictures.FOLDER}/{pictures.keep(CFG['workspace'] / pictures.FOLDER, self.rfile.read(n))}"})
        except ValueError:
            return self._json({"error": "not a picture"}, 400)
        except OSError as e:
            return self._json({"error": f"it couldn't be saved ({e.strerror})"}, 500)

    def _upload(self):
        """Stream one file into <workspace>/uploads. POST /api/upload?name=<file name>, raw bytes as the body.
        Written to a temporary .part file first, so a cancelled upload leaves nothing behind. Never overwrites."""
        name = Path((parse_qs(urlsplit(self.path).query).get("name") or [""])[0]).name.strip()  # no folders
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self._json({"error": "missing file size"}, 411)
        limit = min(CFG["max_upload"], SHARED_MAX_UPLOAD) if CFG["password"] else CFG["max_upload"]
        if not name or name in (".", "..") or name.startswith("."):
            return self._json({"error": "bad file name"}, 400)
        if length > limit:
            return self._json({"error": f"file too large (max {fmt_bytes(limit)})"}, 413)
        try:
            folder = safe_path(UPLOAD_DIR)
            folder.mkdir(parents=True, exist_ok=True)
        except ToolError as e:
            return self._json({"error": str(e)}, 400)
        free = shutil.disk_usage(folder).free
        if length > free - 1024 ** 3:  # keep at least 1 GB free
            return self._json({"error": f"not enough disk space ({fmt_bytes(free)} free)"}, 507)
        part = folder / f".upload-{uuid.uuid4().hex}.part"
        head, got = b"", 0
        try:
            with open(part, "wb") as f:
                while got < length:
                    chunk = self.rfile.read(min(UPLOAD_CHUNK, length - got))
                    if not chunk:
                        raise ConnectionError("upload interrupted")
                    if len(head) < 65536:
                        head += chunk[:65536 - len(head)]
                    f.write(chunk)
                    got += len(chunk)
            stem, suffix, n = Path(name).stem, Path(name).suffix, 1
            target = folder / name
            while target.exists():
                n += 1
                target = folder / f"{stem} ({n}){suffix}"
            os.replace(part, target)
        except Exception as e:
            part.unlink(missing_ok=True)
            try:
                return self._json({"error": f"upload failed: {e}"}, 500)
            except OSError:
                return
        is_text = b"\0" not in head
        if is_text:
            try:
                head.decode("utf-8")
            except UnicodeDecodeError as e:
                is_text = e.start >= len(head) - 3 and got > len(head)  # only a character cut at the sample's end
        return self._json({"path": show(target), "size": got, "text": is_text})

    def do_GET(self):
        if not self._local_only():
            return
        if self._other_site():
            return
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        if url.path == "/api/app":  # for the window program: may it close everything?
            working = any(not r.done for r in list(RUNS.values())) or bool(HUB and any(j["state"] in ("queued", "downloading", "checking") for j in HUB.jobs))
            return self._json({"app": "open-model-chat", "idle": round(time.time() - SEEN["at"]), "working": working, "seen": sorted(SEEN["paths"])})
        if url.path.startswith("/api/"):
            SEEN["at"] = time.time()
            if len(SEEN["paths"]) < 100:
                SEEN["paths"].add(url.path)
        if url.path == "/api/run":  # a page that was refreshed or reopened picks its reply up again
            run = RUNS.get((query.get("id") or [""])[0])
            return self._follow(run) if run else self._json({"error": "not running"}, 404)
        if url.path == "/api/update":  # only asked while "Tell me about new versions" is on
            return self._json({"version": newest_version() if APP_DIR else ""})
        if url.path == "/api/files":
            return self._files(query)
        if url.path == "/api/file":
            return self._file(query)
        if url.path == "/api/find":
            return self._find((query.get("q") or [""])[0])
        if url.path == "/api/voice":
            try:
                return self._json(voice("list"))
            except ToolError as e:
                return self._json({"error": str(e), "languages": []})
        if url.path == "/api/notes":
            cid = (query.get("chat") or [""])[0]
            return self._json({"notes": read_notes(cid)})
        if url.path in ("/api/hub/search", "/api/hub/downloads", "/api/hub/starters"):
            if not HUB:
                return self._json({"error": "Model downloads are off here."}, 403)
            try:
                if url.path.endswith("downloads"):
                    return self._json(HUB.status())
                if url.path.endswith("starters"):
                    return self._json({"models": HUB.starters(), **HUB.about()})
                get = lambda k: (query.get(k) or [""])[0]
                return self._json(HUB.search(get("q"), get("sort"), get("format")))
            except hub.HubError as e:
                return self._json({"error": str(e)})
        if url.path == "/api/servers":
            if SERVERS and isinstance(SWITCH, BuiltIn) and SWITCH.busy():
                return self._json({**SERVERS.status(), "url": "", "known": True, "key": False})  # the one inside the app is in use
            return self._json(SERVERS.status()) if SERVERS else self._json({"error": "The model server can't be changed here."}, 403)
        if url.path in ("/api/github", "/api/github/repos", "/api/github/folders"):
            if not GITHUB:
                return self._json({"error": "GitHub is off here."}, 403)
            try:
                if url.path.endswith("repos"):
                    return self._json({"repos": GITHUB.repos((query.get("q") or [""])[0])})
                return self._json({"folders": GITHUB.copies()} if url.path.endswith("folders") else GITHUB.status())
            except github.GitHubError as e:
                return self._json({"error": str(e)})
        if self.path == "/api/info":
            menu = SWITCH.look() if SWITCH else {}  # first: when this says a model has started, the rest must be about that one
            models, ready, error = [], False, ""
            none = isinstance(SWITCH, BuiltIn) and (SWITCH.starting or not (SWITCH.busy() or SERVERS.chosen or SERVERS.settled))
            if none and not SWITCH.starting:  # no model yet. Look for other programs on the side: on Windows that takes seconds
                threading.Thread(target=SERVERS.settle, daemon=True).start()
            for _ in range(0 if none else 2):
                try:
                    models, ready, error = list_models(), True, ""
                except Exception as e:
                    models, ready, error = [], False, str(e)
                if models or not SERVERS or (isinstance(SWITCH, BuiltIn) and SWITCH.busy()) or not SERVERS.settle():
                    break
                _N_CTX["at"] = _SEES["at"] = 0.0
            return self._json({**menu, "workspace": "" if CFG["password"] else CFG["workspace"].as_posix(), "system": osbits.NAME,
                               "backend": "" if CFG["password"] else CFG["base_url"],
                               "models": models, "default_model": CFG["model"] or (models[0] if models else ""),
                               "model_ready": ready, "error": error, "api": API, "context": context_size() if ready else None, "sees": can_see(CFG["model"] or (models[0] if models else "")) if ready else None, "app": bool(APP_DIR), "commands": CFG["commands"],
                               "voice": voice_possible(), "hub": bool(HUB), "github": bool(GITHUB), "servers": bool(SERVERS), "shared": bool(CFG["password"]), "logged": bool(CFG["chat_log"]), "full_access": CFG["full_access"], "can_free": bool(APP_DIR),
                               "max_upload": min(CFG["max_upload"], SHARED_MAX_UPLOAD) if CFG["password"] else CFG["max_upload"]})
        rel = self.path.split("?")[0].lstrip("/") or "index.html"
        f = (DIST / rel).resolve()
        if DIST not in f.parents or not f.is_file():
            f = DIST / "index.html"
        if not f.is_file():
            return self._send(500, "text/plain", b"UI not built yet: run `npm install && npm run build` in web/")
        types = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
                 ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".ico": "image/x-icon"}
        data = f.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", types.get(f.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache" if f.suffix == ".html" else "max-age=31536000, immutable" if f.parent.name == "assets" else "max-age=300")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'")  # no other page may wrap this one
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if not self._local_only():
            return
        if self.path.split("?")[0] == "/api/upload":
            return self._upload()
        if self.path == "/api/picture":  # a copy of an attached picture, made by the page for the model: upright, and no bigger than it needs
            return self._picture()
        if self.path.split("?")[0] == "/api/voice":
            return self._voice()
        if self.path == "/api/save":
            return self._save()
        if self.path == "/api/steer":
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                content = str(req["content"])
                item = {"id": str(req.get("id") or uuid.uuid4().hex)[:64], "content": content, "pictures": pictures.paths(req)[:20]}
                if not content.strip() or len(content) > STEER_MAX:
                    raise ValueError
            except Exception:
                return self._json({"queued": False, "error": "bad message"}, 400)
            run = RUNS.get(str(req.get("run_id") or ""))
            return self._json({"queued": bool(run) and run.steer(item)})
        if self.path == "/api/stop":
            try:
                run = RUNS[str(json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))["run_id"])]
            except Exception:
                return self._json({"ok": False}, 404)
            run.stop()
            return self._json({"ok": True})
        if self.path == "/api/notes":  # notes that came with an imported chat
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                save_notes(str(req.get("chat") or ""), req.get("notes"))
            except Exception:
                return self._json({"ok": False}, 400)
            return self._json({"ok": True})
        if self.path == "/api/undo":  # take file changes back, or put them back; stops at the first that can't be
            done = []
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                with UNDO_LOCK:
                    for cid in list(req["ids"])[:2000]:
                        undo_change(cid, bool(req.get("redo")))
                        done.append(cid)
            except ToolError as e:
                return self._json({"done": done, "error": str(e)})
            except OSError as e:
                return self._json({"done": done, "error": f"The file couldn't be changed ({e.strerror})."})
            except Exception:
                return self._json({"done": done, "error": "bad request"}, 400)
            return self._json({"done": done})
        if self.path == "/api/hub":  # {"do": "download", "repo", "key"}, {"do": "pause" | "resume" | "remove" | "reveal", "id"} or {"do": "delete", "model"}
            if not HUB:
                return self._json({"error": "Model downloads are off here."}, 403)
            try:
                req = json.loads(self.rfile.read(min(65536, int(self.headers.get("Content-Length", 0)))))
                if req["do"] == "download":
                    HUB.download(str(req["repo"]), str(req["key"]))
                elif req["do"] == "delete" and isinstance(SWITCH, BuiltIn):
                    try:
                        HUB.gone(SWITCH.delete(str(req["model"])))
                    except ToolError as e:
                        return self._json({"error": str(e)})
                elif req["do"] in ("pause", "resume", "remove", "reveal"):
                    getattr(HUB, req["do"])(str(req["id"]))
                else:
                    raise ValueError
                return self._json(HUB.status())
            except hub.HubError as e:
                return self._json({"error": str(e)})
            except Exception:
                return self._json({"error": "bad request"}, 400)
        if self.path == "/api/servers":  # {"url", "key"}: talk to this model server from now on
            try:
                if not SERVERS:
                    return self._json({"error": "The model server can't be changed here."}, 403)
                req = json.loads(self.rfile.read(min(65536, int(self.headers.get("Content-Length", 0)))))
                if SWITCH and SWITCH.starting:
                    return self._json({"error": f"{SWITCH.starting} is still starting. Try again in a moment."})
                SERVERS.choose(req["url"], req.get("key"))
                if isinstance(SWITCH, BuiltIn):
                    SWITCH.engine.forget()
                _N_CTX["at"] = _SEES["at"] = 0.0
                return self._json({"ok": True})
            except servers.ServerError as e:
                return self._json({"error": str(e)})
            except OSError as e:
                return self._json({"error": f"The choice couldn't be saved ({e.strerror})."})
            except Exception:
                return self._json({"error": "bad request"}, 400)
        if self.path == "/api/access":  # {"full": true | false}
            try:
                if not APP_DIR:
                    return self._json({"error": "This is set when the app is started, with --full-access."}, 403)
                freedom(json.loads(self.rfile.read(min(4096, int(self.headers.get("Content-Length", 0)))))["full"] is True)
                return self._json({"ok": True})
            except OSError as e:
                return self._json({"error": f"The choice couldn't be saved ({e.strerror})."})
            except Exception:
                return self._json({"error": "bad request"}, 400)
        if self.path == "/api/github":
            return self._github()
        if self.path == "/api/switch":
            try:
                if not SWITCH:
                    raise ToolError("Switching models is off here.")
                SWITCH.use(str(json.loads(self.rfile.read(min(4096, int(self.headers.get("Content-Length", 0)))))["id"]))
                return self._json({"ok": True})
            except ToolError as e:
                return self._json({"error": str(e)})
            except Exception:
                return self._json({"error": "bad request"}, 400)
        if self.path == "/api/approve":
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                pend = PENDING[req["id"]]
            except Exception:
                return self._json({"ok": False}, 404)
            pend["allow"] = bool(req.get("allow"))
            pend["event"].set()
            return self._json({"ok": True})
        if self.path != "/api/chat":
            return self._send(404, "text/plain", b"not found")
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            if not isinstance(req["messages"], list):
                raise ValueError
            run = start_run(str(req.get("run_id") or ""), bool(req.get("detach")), lambda r: answer(r, req))
        except Exception:
            return self._send(400, "text/plain", b"bad request")
        self._follow(run)

    def _github(self):
        """{"do": "connect" | "cancel" | "disconnect"}, {"do": "get", "repo"}, {"do": "latest", "folder"},
        {"do": "plan", "folder", "message", ...} and then {"do": "send" | "drop", "id"}."""
        if not GITHUB:
            return self._json({"error": "GitHub is off here."}, 403)
        try:
            req = json.loads(self.rfile.read(min(65536, int(self.headers.get("Content-Length", 0)))))
            do = req["do"]
            if do in ("connect", "cancel", "disconnect"):
                getattr(GITHUB, do)()
                return self._json(GITHUB.status())
            if do == "get":
                return self._json(GITHUB.get(req["repo"]))
            if do == "latest":
                return self._json({"text": GITHUB.latest(safe_path(req["folder"]))})
            if do == "plan":
                return self._json({"plan": GITHUB.keep(GITHUB.plan_save(safe_path(req["folder"]), req))})
            if do == "send":
                return self._json({"text": GITHUB.send(str(req["id"]))})
            if do == "drop":
                GITHUB.forget(str(req["id"]))
                return self._json({"ok": True})
            raise ValueError
        except (github.GitHubError, ToolError) as e:
            return self._json({"error": str(e)})
        except (KeyError, TypeError, ValueError, AttributeError):
            return self._json({"error": "bad request"}, 400)
        except OSError as e:
            return self._json({"error": f"That didn't work ({e.strerror})."})

    def _follow(self, run):
        """Send a reply's events to the page: everything so far, then live."""
        q = run.subscribe()
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            ev = {}
            while ev.get("type") != "done":
                try:
                    ev = q.get(timeout=10 if run.detach else 2)
                except queue.Empty:
                    ev = {"type": "ping"}  # fails if the page is gone
                self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
                self.wfile.flush()
        except OSError:
            pass
        finally:
            run.unsubscribe(q)

    def _voice(self):
        """Turn a recording (WAV, as the request body) into text: POST /api/voice?lang=en_IN. With &install=1, get that language instead."""
        query = parse_qs(urlsplit(self.path).query)
        lang = (query.get("lang") or [""])[0]
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            length = -1
        if not 0 <= length <= VOICE_MAX or not re.fullmatch(r"[a-z]{2,3}(_[A-Z]{2})?", lang):
            return self._json({"error": "bad request"}, 400)
        tmp = None
        try:
            if query.get("install"):
                return self._json(voice("install", lang, timeout=1800))
            data = self.rfile.read(length)
            if data[:4] != b"RIFF":
                raise ToolError("That isn't a sound recording.")
            fd, tmp = tempfile.mkstemp(suffix=".wav")
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            return self._json({"text": voice("text", tmp, lang).get("text", "")})
        except ToolError as e:
            return self._json({"error": str(e)})
        finally:
            if tmp:
                os.unlink(tmp)  # recordings are never kept

    def _find(self, q):
        """Files in the workspace whose path contains every word of q, for @ in the message box."""
        words, ws, found, seen = q.lower().split(), CFG["workspace"], [], 0
        for folder, dirs, names in os.walk(ws):
            dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in ("node_modules", "__pycache__", "venv"))
            for n in names:
                seen += 1
                rel = os.path.relpath(os.path.join(folder, n), ws).replace(os.sep, "/")
                if not n.startswith(".") and all(w in rel.lower() for w in words):
                    found.append(rel)
            if seen > 50_000 or len(found) > 5000:
                break

        def rank(rel):  # names that start with what you typed, then names that contain it, then newest
            name, first = os.path.basename(rel).lower(), words[0] if words else ""
            try:
                at = os.stat(ws / rel).st_mtime
            except OSError:
                at = 0
            return (not name.startswith(first), first not in name, -at)
        self._json({"files": sorted(found, key=rank)[:12]})

    def _save(self):
        """Save a text file you edited in the Files panel. Refused if it changed after you opened it."""
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length > 4 * 1024 * 1024:
                return self._json({"error": "That's too big to save from here."}, 413)
            req = json.loads(self.rfile.read(length))
            p, text = browse_path(req["path"]), req["content"]
            if not p.is_file() or not isinstance(text, str):
                raise ToolError("This file is no longer there.")
            if file_version(p) != req.get("version"):
                return self._json({"error": "This file changed after you opened it, so it wasn't saved. Copy your text, then refresh.", "stale": True}, 409)
            if b"\r\n" in p.read_bytes()[:65536]:  # the page only has plain line ends: keep the file's own
                text = text.replace("\r\n", "\n").replace("\n", "\r\n")
            _, change = run_tracked("write_file", {"path": str(p), "content": text})
            return self._json({"ok": True, "version": file_version(p), "change": (change or {}).get("id")})
        except ToolError as e:
            return self._json({"error": str(e)}, 400)
        except OSError as e:
            return self._json({"error": f"The file couldn't be saved ({e.strerror})."}, 500)
        except Exception:
            return self._json({"error": "bad request"}, 400)

    def _files(self, query):
        """List a workspace folder, for the Files panel."""
        try:
            p = browse_path((query.get("path") or ["."])[0])
            if not p.is_dir():
                raise ToolError("not a folder")
            items = []
            for i in p.iterdir():
                try:
                    if not i.name.startswith(".") and browse_path(show(i)):
                        st = i.stat()
                        items.append({"name": i.name, "path": show(i), "dir": i.is_dir(), "size": st.st_size, "time": st.st_mtime})
                except (OSError, ToolError):
                    continue  # broken link, or a link that leads outside
        except (OSError, ValueError, ToolError) as e:
            return self._json({"error": str(e)}, 404)
        items.sort(key=lambda x: (not x["dir"], x["name"].lower()))
        self._json({"path": show(p), "items": items[:2000], "more": max(0, len(items) - 2000)})

    def _file(self, query):
        """Send one workspace file. Never as a web page: it would run with this app's rights."""
        try:
            p = browse_path((query.get("path") or [""])[0])
            if not p.is_file():
                raise ToolError("not a file")
            size, ver = p.stat().st_size, file_version(p)
            f = open(p, "rb")
        except (OSError, ValueError, ToolError) as e:
            return self._json({"error": str(e)}, 404)
        with f:
            start, end, part = 0, size - 1, re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
            if part and (part[1] or part[2]) and size:
                start = int(part[1]) if part[1] else max(0, size - int(part[2]))
                end = min(end, int(part[2])) if part[1] and part[2] else end
                if start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    return self.end_headers()
            else:
                part = None
            self.send_response(206 if part else 200)
            self.send_header("Content-Type", MEDIA.get(p.suffix.lower(), "text/plain; charset=utf-8"))
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("X-File-Version", ver)
            if part:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:")
            self.send_header("Cache-Control", "no-cache")
            if query.get("download"):
                self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + urllib.parse.quote(p.name))
            self.end_headers()
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    chunk = f.read(min(1 << 20, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except OSError:
                pass  # the page stopped loading it


def stop_with_parent():
    """The app's window holds the other end of our input open. When it goes away, also after a crash, so do we."""
    def wait():
        try:
            while os.read(0, 1024):
                pass
        except OSError:
            pass
        _thread.interrupt_main(signal.SIGTERM)
    threading.Thread(target=wait, daemon=True).start()


class Server(ThreadingHTTPServer):
    allow_reuse_address = not osbits.WINDOWS  # on Windows this would let two copies use one port
    daemon_threads = True


def main():
    global APP_DIR, GITHUB, HUB, SERVERS, SWITCH
    env = os.environ.get
    ap = argparse.ArgumentParser(description="Local chat UI with file tools for any OpenAI-compatible model server.")
    ap.add_argument("--backend", default=env("OMC_BACKEND", CFG["base_url"]),
                    help="OpenAI-compatible base URL, e.g. http://127.0.0.1:11434/v1 (Ollama), "
                         "http://127.0.0.1:1234/v1 (LM Studio), http://127.0.0.1:8080/v1 (llama.cpp / lamq)")
    ap.add_argument("--model", default=env("OMC_MODEL", ""), help="model id to use by default (default: first one the server lists)")
    ap.add_argument("--api-key", default=env("OMC_API_KEY", ""), help="API key for the backend, if it needs one")
    ap.add_argument("--workspace", default=env("OMC_WORKSPACE", str(CFG["workspace"])), help="the only folder the model may read or change")
    ap.add_argument("--port", type=int, default=int(env("OMC_PORT", CFG["port"])), help="port for this UI (always bound to 127.0.0.1)")
    ap.add_argument("--password", default=env("OMC_PASSWORD", ""),
                    help="require this password (HTTP Basic auth, any username). Use when sharing through a tunnel.")
    ap.add_argument("--full-access", action="store_true", default=env("OMC_FULL_ACCESS", "") == "1",
                    help="let the file tools read and write anywhere on this computer, not just the workspace "
                         "(local use only; refused together with --password)")
    ap.add_argument("--max-steps", type=int, default=int(env("OMC_MAX_STEPS", "-1")),
                    help="most tool steps the model may take for one message (default 200, or no limit in the downloadable app; 0 = no limit)")
    ap.add_argument("--max-upload-gb", type=float, default=float(env("OMC_MAX_UPLOAD_GB", "50")),
                    help="largest file you can upload, in GB (default 50; capped at 100 MB in --password mode)")
    ap.add_argument("--no-commands", action="store_true", default=env("OMC_NO_COMMANDS", "") == "1",
                    help="turn off the run_command tools (file tools only)")
    ap.add_argument("--image-command", default=env("OMC_IMAGE_COMMAND", ""), metavar="PROGRAM",
                    help="let the model make pictures with this program, run as: PROGRAM prompt width height output.png")
    ap.add_argument("--models-command", default=env("OMC_MODELS_COMMAND", ""), metavar="PROGRAM",
                    help="switch between models from the model menu with this program, run as: PROGRAM list | current | use ID")
    ap.add_argument("--models-dir", default=env("OMC_MODELS_DIR", str(CFG["models_dir"])), metavar="FOLDER",
                    help="where models you download in the app are kept (default ~/Models)")
    ap.add_argument("--chat-log", default=env("OMC_CHAT_LOG", ""), metavar="FOLDER",
                    help="keep a readable copy of every chat in this folder (outside the workspace). Everyone using the page sees a notice about it.")
    ap.add_argument("--app", default="", metavar="FOLDER", help="used by the downloadable app: keep settings in this folder, choose the model server in the page, "
                                                               "and stop when the program that started this one stops")
    a = ap.parse_args()

    CFG.update(base_url=a.backend.rstrip("/"), model=a.model, api_key=a.api_key, port=a.port,
               workspace=Path(a.workspace).expanduser().resolve(), password=a.password, commands=not a.no_commands,
               full_access=a.full_access, max_upload=int(a.max_upload_gb * 1024 ** 3),
               max_steps=a.max_steps if a.max_steps >= 0 else 0 if a.app else CFG["max_steps"], image_command=str(Path(a.image_command).expanduser().resolve()) if a.image_command else None,
               chat_log=Path(a.chat_log).expanduser().resolve() if a.chat_log else None)
    if CFG["full_access"] and CFG["password"]:
        sys.exit("--full-access can't be combined with --password: never give a shared copy access to the whole computer.")
    CFG["workspace"].mkdir(parents=True, exist_ok=True)
    if CFG["image_command"] and not os.access(CFG["image_command"], os.X_OK):
        sys.exit(f"--image-command: {CFG['image_command']} is not a program that can be run.")
    if CFG["chat_log"]:
        if CFG["chat_log"] == CFG["workspace"] or CFG["workspace"] in CFG["chat_log"].parents:
            sys.exit("--chat-log must be outside the workspace, so the model and guests can't read or change it.")
        CFG["chat_log"].mkdir(parents=True, exist_ok=True, mode=0o700)
    if a.models_command and not CFG["password"]:
        program = str(Path(a.models_command).expanduser().resolve())
        if not os.access(program, os.X_OK):
            sys.exit(f"--models-command: {program} is not a program that can be run.")
        SWITCH = Switcher(program)
    if not CFG["password"]:
        HUB = hub.Hub(Path(a.models_dir).expanduser().resolve(), engine_name)
        GITHUB = github.GitHub(CFG["workspace"])
    if a.app and not CFG["password"]:
        APP_DIR = Path(a.app).expanduser().resolve()
        SERVERS = servers.Servers(APP_DIR / "settings.json", CFG)
        if not a.full_access:
            freedom()
        program = engine.find_program()
        if program and not SWITCH:
            SWITCH = BuiltIn(engine.Engine(program, HUB.folder, APP_DIR))
        osbits.login_path()
        osbits.find_certificates()
        stop_with_parent()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # so background commands get stopped
    srv = Server(("127.0.0.1", a.port), Handler)
    if isinstance(SWITCH, BuiltIn):
        HUB.on_done = SWITCH.arrived
        threading.Thread(target=SWITCH.resume, daemon=True).start()
        HUB.gpus = SWITCH.engine.devices
        threading.Thread(target=lambda: setattr(HUB, "pc", hub.computer(HUB.gpus())), daemon=True).start()
    print(f"Open Model Chat: http://127.0.0.1:{a.port}\n  backend:   {CFG['base_url']}\n  workspace: {CFG['workspace']}"
          f"\n  files:     {'FULL ACCESS to this computer' if CFG['full_access'] else 'workspace only'}"
          f"\n  commands:  {'on' if CFG['commands'] else 'off'}\n  password:  {'required' if CFG['password'] else 'none (local only)'}"
          + (f"\n  chat log:  {CFG['chat_log']}" if CFG["chat_log"] else ""), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()
