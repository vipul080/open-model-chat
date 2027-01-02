"""Checks the app from the outside, the same way on macOS, Linux and Windows: files, commands, settings, the built-in engine.

    python tests/check.py                          uses the engine in ./engine, or the one named in OMC_ENGINE
    python tests/check.py --model FILE.gguf        also holds a real conversation with this model, including a tool
"""
import argparse
import http.server
import json
import os
import shutil
import socket
import subprocess
import sys
import struct
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import engine  # noqa: E402
import osbits  # noqa: E402
import tiny_model  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--model")
ap.add_argument("--eyes", help="the mmproj file that goes with --model")
ap.add_argument("--app", default=str(HERE.parent / "app.py"))
args = ap.parse_args()
passed, failed = [], []
BEGAN, slowest = time.time(), (0, "")


def check(name, fine, more=""):
    (passed if fine else failed).append(name)
    if not fine:
        print("FAILED:", name, str(more)[:600], flush=True)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Pretend(http.server.BaseHTTPRequestHandler):
    """A model server that does what the message says: {"tool": name, ...arguments}."""
    sees, got, full = False, {}, ""

    def log_message(self, *a):
        pass

    def out(self, body, kind="application/json"):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.out(json.dumps({"tag_name": "v99.1.0"} if self.path == "/newest" else {"data": [{"id": "pretend", "vision": self.sees}]}).encode())

    def do_POST(self):
        Pretend.got = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        last = Pretend.got["messages"][-1]
        size = len(json.dumps(Pretend.got["messages"])) // 4
        if self.full and size > 9000:  # the chat is too long for this server
            body = json.dumps({"error": {"message": self.full.format(need=size, have=9000)}}).encode()
            self.send_response(400)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        d = {"content": "Done."}
        if last["role"] == "user" and isinstance(last["content"], str) and last["content"].startswith("{"):
            c = json.loads(last["content"])
            d = {"tool_calls": [{"index": 0, "id": "c1", "type": "function", "function": {"name": c.pop("tool"), "arguments": json.dumps(c)}}]}
        end = {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls" if "tool_calls" in d else "stop"}]}
        self.out("".join(f"data: {json.dumps(e)}\n\n" for e in [{"choices": [{"index": 0, "delta": d}]}, end]).encode() + b"data: [DONE]\n\n", "text/event-stream")


def png(colour, side=256):
    def part(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0))
            + part(b"IDAT", zlib.compress((b"\0" + bytes(colour) * side) * side)) + part(b"IEND", b""))


root = Path(tempfile.mkdtemp(prefix="omc-check-")).resolve()
work, data, models = root / "Work-folder", root / "data", root / "models"
models.mkdir()
port = free_port()
proc = None


def start():
    global proc
    log = open(root / "app.log", "ab")
    proc = subprocess.Popen([sys.executable, "-I", "-B", "-X", "utf8", args.app, "--app", str(data), "--port", str(port), "--workspace", str(work), "--models-dir", str(models)],
                            stdin=subprocess.PIPE, stdout=log, stderr=log, **osbits.APART)
    for _ in range(150):
        try:
            return call("/api/app")
        except OSError:
            time.sleep(0.2)
    print((root / "app.log").read_text("utf-8", "replace"))
    sys.exit("The app didn't start.")


def call(path, body=None, **headers):
    global slowest
    t = time.time()
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", json.dumps(body).encode() if body is not None else None, {"Content-Type": "application/json", **headers})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        return {"code": e.code}
    finally:
        slowest = max(slowest, (round(time.time() - t, 1), path))


def chat(message, allow=True, turbo=True, model="", limit=300, pictures=(), before=(), **more):
    """Everything that happened in one reply."""
    body = {"messages": [*before, {"role": "user", "content": message if isinstance(message, str) else json.dumps(message), **({"pictures": pictures} if pictures else {})}], "auto_run": turbo, "run_id": os.urandom(8).hex(), "model": model, **more}
    req, out, end = urllib.request.Request(f"http://127.0.0.1:{port}/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"}), [], time.time() + limit
    with urllib.request.urlopen(req, timeout=limit) as r:
        for line in r:
            line = line.decode().strip().removeprefix("data: ")
            if not line.startswith("{"):
                continue
            out.append(json.loads(line))
            if out[-1]["type"] == "approve":
                call("/api/approve", {"id": out[-1]["id"], "allow": allow})
            if out[-1]["type"] == "done" or time.time() > end:
                break
    return out


def tool(message, **more):
    out = chat(message, **more)
    return json.dumps(next((e for e in out if e["type"] == "tool"), out), ensure_ascii=False)


def until(what, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        got = what()
        if got:
            return got
        time.sleep(0.25)
    return what()


try:
    # ---------- files, commands, settings
    web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Pretend)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    os.environ["OMC_RELEASES"] = f"http://127.0.0.1:{web.server_port}/newest"
    start()
    info = call("/api/info")
    check("starts", info.get("servers") and info.get("can_free") and info["system"] == osbits.NAME, info)
    check("workspace with / as in a link", info["workspace"] == work.as_posix(), info["workspace"])
    check("server chosen", call("/api/servers", {"url": f"http://127.0.0.1:{web.server_port}"}).get("ok") is True)
    check("server used", call("/api/info")["models"] == ["pretend"])
    tool({"tool": "write_file", "path": "sub dir/héllo.txt", "content": "one\ntwo ✓\n"})
    f = work / "sub dir" / "héllo.txt"
    check("file written exactly", f.is_file() and f.read_bytes() == "one\ntwo ✓\n".encode(), f.read_bytes() if f.is_file() else "missing")
    tool({"tool": "append_file", "path": "sub dir/héllo.txt", "content": "three\n"})
    check("file added to exactly", f.read_bytes() == "one\ntwo ✓\nthree\n".encode())
    check("paths with /", "sub dir/héllo.txt" in tool({"tool": "search_files", "query": "two"}))
    check("found for @", call("/api/find?q=llo")["files"] == ["sub dir/héllo.txt"], call("/api/find?q=llo"))
    check("files panel", [i["path"] for i in call("/api/files?path=sub%20dir").get("items", [])] == ["sub dir/héllo.txt"])
    check("outside is closed", "outside the workspace" in tool({"tool": "write_file", "path": str(root / "no.txt"), "content": "x"}) and not (root / "no.txt").exists())
    check("outside is closed, sideways", "outside the workspace" in tool({"tool": "read_file", "path": "../app.log"}))
    check("knows the newest version", call("/api/update") == {"version": "99.1.0"}, call("/api/update"))

    def offered():
        return "look_at_picture" in [t["function"]["name"] for t in Pretend.got["tools"]]

    def shown():
        return sum(p["type"] == "image_url" for m in Pretend.got["messages"] if isinstance(m["content"], list) for p in m["content"])
    (work / "red.png").write_bytes(png((230, 20, 20)))
    chat("hi")
    check("no eyes, no looking", not offered())
    Pretend.sees = True
    call("/api/servers", {"url": f"http://127.0.0.1:{web.server_port}"})
    say = tool({"tool": "look_at_picture", "path": "red.png"})
    check("looks at a picture", offered() and shown() == 1 and "Opened red.png" in say and call("/api/info")["sees"] is True, say)
    copy = json.loads(say)["message"]["pictures"][0]
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/file?path={copy}", timeout=10) as r:
        check("the page can show what it saw", r.read() == png((230, 20, 20)))
    check("told how pictures work", "look_at_picture only for" in Pretend.got["messages"][0]["content"])
    chat("hi", tools=False)
    check("tools off: none offered, none mentioned", "tools" not in Pretend.got and "read_file" not in json.dumps(Pretend.got), Pretend.got["messages"][0])
    for name, words in (("llama.cpp", "request ({need} tokens) exceeds the available context size ({have} tokens), try increasing it"),
                        ("Splash", "prompt exceeds the context window: {need} tokens > {have} maximum input tokens"),
                        ("vLLM", "This model's maximum context length is {have} tokens. However, you requested {need} tokens in the messages.")):
        Pretend.full = words
        old = [{"role": r, "content": f"{r} {n} " + "word " * 300} for n in range(40) for r in ("user", "assistant")]
        out = chat("and now?", before=old)
        said = [e for e in out if e["type"] == "message"]
        check(f"a chat too long for {name} goes on", said and not any(e["type"] == "error" for e in out) and Pretend.got["messages"][-1]["content"] == "and now?" and len(Pretend.got["messages"]) < 60, out[-3:])
    Pretend.full = ""
    check("only pictures", "PNG, JPEG or GIF" in tool({"tool": "look_at_picture", "path": "sub dir/héllo.txt"}))
    chat("and these?", pictures=[copy, "../app.log", "sub dir/héllo.txt"])
    check("attached pictures are shown, and nothing else", shown() == 1, Pretend.got["messages"][-1:])
    say = tool({"tool": "run_command", "command": "echo \"héllo 'there'\"; echo two"})
    check("command", "exit code 0" in say and "héllo 'there'" in say and "two" in say, say)
    check("command that fails", "exit code 3" in tool({"tool": "run_command", "command": "exit 3"}))
    say = tool({"tool": "run_command", "command": f'& "{sys.executable}" -c "import sys; sys.exit(7)"' if osbits.WINDOWS else f'"{sys.executable}" -c "import sys; sys.exit(7)"'})
    check("program that fails", "exit code 7" in say, say)
    check("command refused", "declined" in tool({"tool": "run_command", "command": "echo no"}, allow=False, turbo=False).lower())
    wait = f'import time,os; open("pid","w").write(str(os.getpid())); print("http ready",flush=True); time.sleep(600)'
    (work / "wait.py").write_text(wait)
    say = tool({"tool": "run_command", "command": f'{"& " if osbits.WINDOWS else ""}"{sys.executable}" wait.py', "background": True})
    check("runs in the background", "still running" in say, say)

    def alive(pid):
        if osbits.WINDOWS:
            return str(pid) in subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True).stdout
        return subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()[:1] not in ("", "Z")
    child = int(until(lambda: (work / "pid").is_file() and (work / "pid").read_text()))
    check("its program is running", alive(child))
    check("full access starts off", not info["full_access"])
    check("full access, not from other sites", call("/api/access", {"full": True}, Origin="https://evil.example").get("code") == 403)
    call("/api/access", {"full": True})
    tool({"tool": "write_file", "path": str(root / "yes.txt"), "content": "x"})
    check("full access on", (root / "yes.txt").is_file() and call("/api/info")["full_access"])
    pc = call("/api/hub/downloads")["computer"]
    check("knows this computer", pc["ram"] > 2 ** 30 and pc["room"] > 2 ** 29 and pc["name"], pc)
    print("This computer:", pc["name"], f"{pc['ram'] / 2 ** 30:.0f} GB")
    proc.stdin.close()
    proc.wait(15)
    check("background command stopped with the app", until(lambda: not alive(child), 5))
    start()
    info = call("/api/info")
    check("remembers the choices", info["full_access"] and info["models"] == ["pretend"], info)
    call("/api/access", {"full": False})

    # ---------- the built-in engine
    program = engine.find_program()
    if not program:
        print("No engine here, so it wasn't checked.")
    else:
        check("no models yet", info.get("engine") and info["choices"] == [], info)
        (models / "Tiny-Q4_K_M").mkdir()
        tiny_model.write(models / "Tiny-Q4_K_M" / "Tiny-Q4_K_M.gguf")
        (models / "Tiny-Q4_K_M" / "mmproj-F16.gguf").write_bytes(b"not eyes")  # it has to start without them
        (models / "Broken-Q8_0.gguf").write_bytes((models / "Tiny-Q4_K_M" / "Tiny-Q4_K_M.gguf").read_bytes()[:30000])
        tiny_model.write(models / "Strange-Q8_0.gguf", "nosuchthing")
        (models / "mmproj-Tiny.gguf").write_bytes(b"x")
        (models / "Half-Q8_0-00001-of-00002.gguf").write_bytes(b"x")
        names = until(lambda: (lambda c: c if len(c) == 3 else None)(call("/api/info")["choices"]), 30) or []
        check("lists whole models only", sorted(c["name"] for c in names) == ["Broken", "Strange", "Tiny"], names)

        def switch(name, seconds=180):
            r = call("/api/switch", {"id": next(c["id"] for c in names if c["name"] == name)})
            return r if r.get("error") else until(lambda: (lambda i: None if i["starting"] else i)(call("/api/info")), seconds)
        i = switch("Strange")
        check("says it can't run a type", "can't run this type" in i.get("switch_error", "") and not i["choice"], i)
        i = switch("Tiny")
        check("starts a model", i.get("choice") == "Tiny-Q4_K_M/Tiny-Q4_K_M.gguf" and i["model_ready"] and i["models"] == ["Tiny"], i)
        check("starts without its broken eyes", i.get("sees") is False, i)
        check("knows its context", (i.get("context") or 0) >= 4096, i)
        for _ in range(5):  # this model writes nonsense, and now and then its first word is the end of the reply
            out = chat("hi", tools=False)
            if any(e["type"] in ("content", "error") for e in out):
                break
        check("answers", any(e["type"] == "content" for e in out) and not any(e["type"] == "error" for e in out), out[-3:])
        where = json.loads(json.dumps(call("/api/info")))["backend"]
        try:
            urllib.request.urlopen(urllib.request.Request(where + "/chat/completions", b"{}"), timeout=10)
            check("other programs can't use the engine", False)
        except urllib.error.HTTPError as e:
            check("other programs can't use the engine", e.code == 401, e.code)
        engine_pid = int((data / "engine.pid").read_text())
        check("the engine runs", alive(engine_pid))
        proc.kill()  # as in a crash
        proc.wait(10)
        start()
        check("no second engine after a crash", until(lambda: not alive(engine_pid), 10))
        i = until(lambda: (lambda i: i if i.get("choice") and i["model_ready"] else None)(call("/api/info")), 120) or call("/api/info")
        check("opens the last model by itself", i.get("choice") == "Tiny-Q4_K_M/Tiny-Q4_K_M.gguf", i)
        eng, held = engine.Engine(engine.find_program(), models, root / "other"), threading.Event()
        threading.Thread(target=lambda: (eng.lock.acquire(), held.set(), time.sleep(3), eng.lock.release()), daemon=True).start()
        held.wait(5)
        t = time.time()
        check("the page doesn't wait while a model starts", eng.running() == "" and time.time() - t < 2, time.time() - t)
        i = switch("Broken")
        check("says a file is damaged", bool(i.get("switch_error")) and not i["choice"], i)
        print("Broken file:", i.get("switch_error"))
        check("only deletes models", "error" in call("/api/hub", {"do": "delete", "model": "../app.log"}) and (root / "app.log").is_file())
        r = call("/api/hub", {"do": "delete", "model": "Strange-Q8_0.gguf"})
        check("deletes a model", "error" not in r and not (models / "Strange-Q8_0.gguf").exists() and (models / "Broken-Q8_0.gguf").is_file(), r)
        if args.model:
            (models / "Real-Q4_K_M").mkdir()
            shutil.copy(args.model, models / "Real-Q4_K_M" / "Real-Q4_K_M.gguf")
            if args.eyes:
                shutil.copy(args.eyes, models / "Real-Q4_K_M" / "mmproj-F16.gguf")
            until(lambda: any(c["name"] == "Real" for c in call("/api/info")["choices"]), 30)
            names = call("/api/info")["choices"]
            t = time.time()
            i = switch("Real", 600)
            check("starts a real model", i.get("choice") == "Real-Q4_K_M/Real-Q4_K_M.gguf", i)
            print(f"Real model: ready in {time.time() - t:.0f} s, context {i.get('context')}")
            t = time.time()
            for _ in range(3):  # such a small one makes mistakes
                out = chat("Create a file named note.txt that contains exactly the word banana. Use the write_file tool.", effort="none", limit=300)
                if (work / "note.txt").is_file():
                    break
            print(f"Real model: answered in {time.time() - t:.0f} s:", "".join(e.get("text", "") for e in out if e["type"] == "content")[:300])
            check("a real model uses a tool", (work / "note.txt").is_file() and "banana" in (work / "note.txt").read_text("utf-8"), [e for e in out if e["type"] not in ("content", "reasoning", "status", "ping")])
            if args.eyes:
                check("a real model has eyes", i.get("sees") is True, i)
                t, said = time.time(), ""
                for _ in range(3):
                    out = chat("What is the main colour of this picture? Answer with one word.", pictures=["red.png"], effort="none", tools=False, limit=300)
                    said = "".join(e.get("text", "") for e in out if e["type"] == "content")
                    if "red" in said.lower():
                        break
                print(f"Real model: saw the picture in {time.time() - t:.0f} s: {said[:100]!r}")
                check("a real model sees red", "red" in said.lower(), out[-4:])
            r = call("/api/hub", {"do": "delete", "model": "Real-Q4_K_M/Real-Q4_K_M.gguf"})
            check("deletes the model in use", "error" not in r and not (models / "Real-Q4_K_M").exists() and not call("/api/info")["choice"], r)
        switch("Tiny")
        engine_pid = int((data / "engine.pid").read_text())
        check("another server closes the engine", call("/api/servers", {"url": f"http://127.0.0.1:{web.server_port}"}).get("ok") and until(lambda: not alive(engine_pid), 10))
        i = call("/api/info")
        check("and is used", i["models"] == ["pretend"] and not i["choice"], i)
        switch("Tiny")
        engine_pid = int((data / "engine.pid").read_text())
        proc.stdin.close()
        proc.wait(15)
        check("the engine stops with the app", until(lambda: not alive(engine_pid), 10))
finally:
    if proc and proc.poll() is None:
        try:
            proc.stdin.close()
            proc.wait(10)
        except (OSError, subprocess.TimeoutExpired):
            osbits.kill_tree(proc, now=True)
    if failed:
        for n in ("app.log", "data/engine.log"):
            if (root / n).is_file():
                print(f"---- end of {n}\n" + (root / n).read_text("utf-8", "replace")[-2500:])
    osbits.remove_tree(root)
print(f"Took {time.time() - BEGAN:.0f} s; the slowest answer took {slowest[0]} s: {slowest[1]}")
print(f"{len(passed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
