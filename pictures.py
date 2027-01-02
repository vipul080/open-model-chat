"""Pictures in a chat, for models that can see. In the chat a message only holds the pictures' paths;
they're read and added when the message goes to the model."""
import base64
import hashlib
import json
import os
import urllib.request
from pathlib import Path

MOST = 20 * 1024 ** 2   # bytes in one picture
NEWEST = 8              # how many pictures the model gets at once; for older ones it's told there was one
KEPT = 400              # how many copies the folder holds
FOLDER = ".chat-pictures"
NOTE = "[Automatic message from the app: here is the picture you opened with look_at_picture.]"


def kind(head: bytes):
    """(type, ending) from a file's first bytes, or None if it isn't a picture a model can take."""
    for start, mime, end in ((b"\x89PNG\r\n\x1a\n", "image/png", ".png"), (b"\xff\xd8\xff", "image/jpeg", ".jpg"), (b"GIF8", "image/gif", ".gif")):
        if head.startswith(start):
            return mime, end
    return None


def keep(folder: Path, data: bytes) -> str:
    """Put a copy in the folder, named after what's in it, so the chat keeps showing the model what it saw then. -> the file's name"""
    what = kind(data[:16])
    if not what:
        raise ValueError("This isn't a PNG, JPEG or GIF picture.")
    folder.mkdir(parents=True, exist_ok=True)
    p = folder / (hashlib.sha256(data).hexdigest()[:24] + what[1])
    if p.exists():
        os.utime(p)
    else:
        part = p.with_name(p.name + ".part")
        part.write_bytes(data)
        os.replace(part, p)
        old = sorted((f for f in folder.iterdir() if f.is_file()), key=lambda f: f.stat().st_mtime)
        for f in old[:-KEPT]:
            f.unlink(missing_ok=True)
    return p.name


def paths(message) -> list:
    got = message.get("pictures")
    return [p for p in got if isinstance(p, str)] if isinstance(got, list) else []


def expand(messages: list, sees: bool, load) -> list:
    """The messages as the model server wants them. load(path) -> (type, bytes), or None if the picture is gone."""
    if not any("pictures" in m for m in messages):
        return messages
    newest = set([(i, k) for i, m in enumerate(messages) for k in range(len(paths(m)))][-NEWEST:])
    out, opened = [], []

    def parts(i, m):
        for k, p in enumerate(paths(m)):
            got = load(p) if (i, k) in newest else None
            if got:
                yield {"type": "image_url", "image_url": {"url": f"data:{got[0]};base64,{base64.b64encode(got[1]).decode()}"}}
            else:
                yield {"type": "text", "text": "[A picture was here. It isn't shown again; open it with look_at_picture if you need it.]"}

    def show_opened():
        if opened:  # right after the tool results: many models only take pictures in a user's message
            out.append({"role": "user", "content": [{"type": "text", "text": NOTE}, *opened]})
            opened.clear()
    for i, m in enumerate(messages):
        if m.get("role") != "tool":
            show_opened()
        clean = {k: v for k, v in m.items() if k != "pictures"}
        if paths(m) and isinstance(m.get("content"), str):
            if m.get("role") == "tool":
                if sees:
                    opened.extend(parts(i, m))
            elif m.get("role") == "user":
                clean["content"] = ([{"type": "text", "text": m["content"]}, *parts(i, m)] if sees else
                                    m["content"] + "\n\n[Automatic note from the app: you can't see pictures, so you don't know what the attached picture shows. Say so if it matters.]")
        out.append(clean)
    show_opened()
    return out


def server_sees(root: str, model: str, request) -> bool:
    """Does the model that runs now understand pictures? Every kind of model server says it in its own way.
    request(url) -> a request with the server's key."""
    def ask(path, body=None):
        r = request(root + path)
        if body is not None:
            r.data = json.dumps(body).encode()
            r.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(r, timeout=3) as a:
                d = json.load(a)
            return d if isinstance(d, dict) else {}
        except (OSError, ValueError):
            return {}

    def entry(d):
        rows = [r for r in d.get("data") or [] if isinstance(r, dict)]
        return next((r for r in rows if r.get("id") == model), rows[0] if rows else {})
    d = ask("/props")
    if isinstance(d.get("modalities"), dict):  # llama.cpp
        return d["modalities"].get("vision") is True
    m = entry(ask("/v1/models"))  # Splash and others
    if "vision" in m:
        return m["vision"] is True
    for k in ("input_modalities", "modalities", "capabilities"):
        if isinstance(m.get(k), list):
            return bool({"image", "vision", "multimodal"} & {str(x) for x in m[k]})
    d = ask("/api/show", {"model": model})  # Ollama
    if isinstance(d.get("capabilities"), list):
        return "vision" in d["capabilities"]
    return entry(ask("/api/v0/models")).get("type") == "vlm"  # LM Studio
