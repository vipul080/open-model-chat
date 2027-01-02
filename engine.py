"""The built-in model engine: runs the GGUF models in the models folder, so no other program is needed.

The engine itself is llama.cpp's llama-server (https://github.com/ggml-org/llama.cpp, MIT license), which the downloadable
app has inside. This file chooses its settings, starts it on a private port with a random key, and stops it.
"""
import atexit
import json
import os
import platform
import re
import secrets
import signal
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import osbits
from hub import EXTRA, QUANT, SPLIT

GB = 1e9
IDLE = 30 * 60            # seconds without a message until the model leaves the memory; it comes back by itself
START = 15 * 60           # longest a model may take to load (a big one from a slow disk)
CHAT_MEMORY = 6 * GB      # most memory for remembering the conversation; the engine picks the length that fits in it

# The model types this engine version can load: the names in its src/llama-arch.cpp.
TYPES = set("""
llama llama4 deci falcon grok gpt2 gptj gptneox mpt baichuan starcoder refact bloom stablelm qwen qwen2 qwen2moe qwen2vl sensenova_u1 qwen3 aion flint
qwen3moe clover_moe qwen3next qwen3vl qwen3vlmoe qwen35 qwen35moe clef clef-omni clef2 vllm-decision2 qwen4exp phi2 phi3 phimoe plamo plamo2 plamo3
codeshell orion internlm2 minicpm minicpm3 gemma gemma2 gemma3 gemma3n gemma4 starcoder2 mamba mamba2 maple jamba falcon-h1 xverse command-r cohere2
cohere2moe dbrx olmo olmo2 olmoe muse-glimmer muse-spark openelm arctic deepseek deepseek2 deepseek32 deepseek4 deepseek41 xing4_0 chatglm glm4
glm4moe glm-dsa glm-loop bitnet jais jais2 nemotron nemotron_h nemotron_h_moe metis16 exaone exaone4 exaone-moe rwkv6 rwkv6qwen2 rwkv7 arwkv7 granite
granitemoe granitehybrid graniteswitch granite_swa chameleon plm bailingmoe bailingmoe2 bailingmoe3 dots1 dots3note arcee afmoe minicpm5_moe laguna
ernie4_5 ernie4_5-moe hunyuan-moe hunyuan-dense hunyuan_vl hy_v3 hy_v4 hy_v4_flash smollm3 gpt-oss lfm2 lfm2moe lfm3 quark zaya1 dream smallthinker
llada llada-moe seed_oss grovemoe apertus minimax-01 hrm_text limite minimax-m2 minimax-m3 cogvlm rnd1 mistral3 mistral4 mistral-large4 nemochonk
mimo2 step35 spark2_5 maincoder maion-coder kimi-linear kimi-k3 kimi-k31 raon1 glm5-next talkie mellum nanbeige moshi k2-horizon beam ergo bienenelfe1
kolibri1 ricursive inkling2 inkling2_loop domynedge
""".split())


class EngineError(Exception):
    """A problem to show to the person."""


def find_program():
    """The engine inside the app, or the one named in OMC_ENGINE. None: this copy has no engine."""
    name = "llama-server.exe" if osbits.WINDOWS else "llama-server"
    named = os.environ.get("OMC_ENGINE")
    if osbits.MAC and platform.machine() != "arm64" and not named:
        return None  # its makers only build it for Apple Silicon
    p = Path(named) if named else Path(__file__).resolve().parent / "engine" / name
    return p if p.is_file() and os.access(p, os.X_OK) else None


class Engine:
    def __init__(self, program: Path, folder: Path, data: Path):
        self.program, self.folder, self.data = program, folder, data
        self.proc = self.job = None
        self.id, self.url, self.key, self.crashed = "", "", "", ""
        self.lock = threading.RLock()
        self._devices, self._asking = None, threading.Lock()
        self._clean_up()
        try:
            self.last = str(json.loads((data / "engine.json").read_text("utf-8")).get("model") or "")
        except (OSError, ValueError, AttributeError):
            self.last = ""
        atexit.register(self.stop)

    # ---------- the models on this computer ----------
    def models(self):
        """[{id, name, hint, folder, file, size, parts, eyes}] for every whole model in the models folder. id: the first file's place in it."""
        found = []
        try:
            places = [self.folder] + sorted((p for p in self.folder.iterdir() if p.is_dir() and not p.name.startswith(".")), key=lambda p: p.name.lower())
        except OSError:
            return found
        for place in places:
            sets = {}
            try:
                there = list(os.scandir(place))
                eyes = sorted(f.name for f in there if "mmproj" in f.name.lower() and f.name.lower().endswith(".gguf") and f.is_file())
                files = [f for f in there if f.name.lower().endswith(".gguf") and not f.name.startswith(".") and not EXTRA.search(f.name) and f.is_file()]
                for f in files:
                    m = SPLIT.search(f.name[:-5])
                    sets.setdefault((f.name[:m.start()], int(m[2])) if m else (f.name[:-5], 1), []).append((int(m[1]) if m else 1, f.name, f.stat().st_size))
            except OSError:
                continue
            for (stem, count), parts in sorted(sets.items()):
                parts.sort()
                if [p[0] for p in parts] != list(range(1, count + 1)):
                    continue  # a part is missing
                size, q = sum(p[2] for p in parts), QUANT.search(stem)
                base = (stem[:q.start()] if q else stem).strip("-_. ").lower()  # eyes: the file that lets it see pictures
                name = re.sub(r"[-_ ]+", " ", stem[:q.start()] if q else stem).strip(" .") or stem
                found.append({"id": (place / parts[0][1]).relative_to(self.folder).as_posix(), "name": name[:80], "hint": " · ".join(x for x in (q[1] if q else "", f"{size / GB:.1f} GB") if x),
                              "folder": str(place), "file": parts[0][1], "size": size, "parts": [p[1] for p in parts],
                              "eyes": next((e for e in eyes if (len(sets) == 1 and place != self.folder) or (base and base in e.lower())), "")})
        return found

    def delete(self, m):
        """Delete one of models(), with its eyes if no other model uses them, and its folder if that leaves it empty."""
        place, rest = Path(m["folder"]), [x for x in self.models() if x["folder"] == m["folder"] and x["id"] != m["id"]]
        for name in m["parts"] + ([m["eyes"]] if m["eyes"] and not any(x["eyes"] == m["eyes"] for x in rest) else []):
            for left in range(20, -1, -1):  # Windows lets go of a file a moment after the engine has stopped
                try:
                    (place / name).unlink(missing_ok=True)
                    break
                except PermissionError:
                    if not left:
                        raise
                    time.sleep(0.25)
        if place != self.folder:
            try:
                place.rmdir()
            except OSError:
                pass  # something else is in there

    def devices(self):
        """[(name, bytes)]: the graphics chips the engine can use."""
        with self._asking:
            if self._devices is not None:
                return self._devices
            try:
                r = subprocess.run([str(self.program), "--list-devices"], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
                                   stdin=subprocess.DEVNULL, env=self._env(), **osbits.QUIET)
                seen = re.findall(r"^\s+(\S+): (.+) \((\d+) MiB, \d+ MiB free\)", r.stdout + r.stderr, re.M)
                self._devices = [(n.strip(), int(mb) * 2 ** 20) for _, n, mb in seen if int(mb) > 0 and not re.search(r"llvmpipe|lavapipe|SwiftShader|Basic Render", n, re.I)]
            except (OSError, subprocess.SubprocessError):
                self._devices = []
            return self._devices

    # ---------- running one ----------
    def running(self):
        """The id of the model that runs now ("" for none)."""
        if not self.lock.acquire(timeout=0.3):
            return ""  # one is being started or closed, which can take minutes: don't make the page wait for that
        try:
            if self.proc and self.proc.poll() is not None:
                self.proc, self.crashed, self.id = None, self._why() or "The model stopped. Choose it again to start it.", ""
            return self.id if self.proc else ""
        finally:
            self.lock.release()

    def use(self, mid):
        """Close the running model and start this one. Returns when it can answer."""
        m = next((m for m in self.models() if m["id"] == mid), None)
        if not m:
            raise EngineError("That model is no longer there.")
        with self.lock:
            self.stop()
            self.crashed = ""
            gpu, eyes = self.devices(), m["eyes"]
            try:
                try:
                    self._start(m, gpu, eyes)
                except EngineError as e:
                    if not eyes or "can't run this type" in str(e) or "too long" in str(e) or ("damaged" in str(e) and not self._eyes_failed()):
                        raise
                    eyes = ""
                    self._start(m, gpu)  # without its eyes it can still talk
            except EngineError as e:
                if not gpu or "can't run this type" in str(e) or "damaged" in str(e):
                    raise
                self._start(m, [], eyes)  # a graphics driver can be the problem: try once more on the processor alone
            self._remember(mid)

    def _start(self, m, gpu, eyes=""):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        key = secrets.token_urlsafe(32)
        cmd = [str(self.program), "-m", str(self.folder / m["id"]), "--host", "127.0.0.1", "--port", str(port), "--alias", m["name"], "--no-ui", "--offline",
               "--jinja", "--parallel", "1", "--sleep-idle-seconds", str(IDLE)]
        if eyes:
            cmd += ["--mmproj", str(Path(m["folder"]) / eyes), "--image-max-tokens", "2048"]  # a bigger picture would only cost time
        if gpu:
            # the context becomes as long as fits. Without a limit it would take all graphics memory, also for a small model
            spare = max(1.5 * GB, gpu[0][1] - m["size"] - CHAT_MEMORY) if len(gpu) == 1 else 1.5 * GB
            cmd += ["--fit-ctx", "16384", "--fit-target", str(int(spare / 2 ** 20))]
        else:
            cmd += ["--device", "none", "--ctx-size", "32768" if osbits.memory() - m["size"] > 10 * GB else "16384"]
        self.data.mkdir(parents=True, exist_ok=True)
        with open(self.data / "engine.log", "wb") as log:
            try:
                self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, env=self._env(LLAMA_API_KEY=key), cwd=self.program.parent, **osbits.APART)
            except OSError as e:
                raise EngineError(f"The built-in engine couldn't start ({e.strerror}).")
        self.job = osbits.stop_when_i_stop(self.proc)
        self._note_pid(self.proc.pid)
        end, root = time.time() + START, f"http://127.0.0.1:{port}"
        while time.time() < end:
            if self.proc.poll() is not None:
                self.proc = None
                raise EngineError(self._why() or "This model couldn't start. It may need more memory than is free: close other apps or try a smaller version.")
            try:
                with urllib.request.urlopen(root + "/health", timeout=3) as r:
                    if r.status == 200:
                        self.id, self.url, self.key = m["id"], root + "/v1", key
                        return
            except (OSError, ValueError):
                pass  # 503 while it loads
            time.sleep(0.25)
        self.stop()
        raise EngineError("This model took too long to start.")

    def stop(self):
        with self.lock:
            p, self.proc, self.id, self.url, self.key = self.proc, None, "", "", ""
            if p and p.poll() is None:
                osbits.kill_tree(p)
            if p:
                self._note_pid(None)

    def forget(self):
        """Another model server was chosen: close the model, and don't open it again next time."""
        self.stop()
        self._remember("")

    def _eyes_failed(self):
        try:
            return bool(re.search(r"failed to load (multimodal|clip|CLIP|mmproj)|mmproj.*fail|clip_init|mtmd", (self.data / "engine.log").read_bytes()[-20_000:].decode("utf-8", "replace")))
        except OSError:
            return False

    def _why(self):
        """What went wrong, from the end of the engine's log."""
        try:
            with open(self.data / "engine.log", "rb") as f:
                f.seek(max(0, os.fstat(f.fileno()).st_size - 20_000))
                said = f.read().decode("utf-8", "replace")
        except OSError:
            return ""
        if re.search(r"version .(GLIBC|GLIBCXX|CXXABI)_", said):
            return "The built-in engine needs a newer Linux, such as Ubuntu 24.04 or Debian 13. Until then, connect Ollama or another server."
        if "unknown model architecture" in said:
            return "The built-in engine can't run this type of model yet."
        if re.search(r"failed to allocate|out of memory|OutOfDeviceMemory|unable to allocate|ErrorOutOf", said, re.I):
            return "There isn't enough free memory for this model. Close other apps, or try a smaller version."
        if re.search(r"invalid magic|tensor .* out of bounds|file is corrupted|not within the file bounds", said, re.I):
            return "This model's file is damaged or incomplete. Download it again."
        return ""

    # ---------- small things ----------
    def _env(self, **more):
        env = {k: v for k, v in os.environ.items() if not k.startswith("LLAMA_")}  # settings for another llama.cpp would change this one
        if not osbits.WINDOWS and not osbits.MAC:
            env["LD_LIBRARY_PATH"] = os.pathsep.join(x for x in (str(self.program.parent), env.get("LD_LIBRARY_PATH")) if x)
        return {**env, **more}

    def _remember(self, mid):
        self.last = mid
        try:
            self.data.mkdir(parents=True, exist_ok=True)
            part = self.data / "engine.json.part"
            part.write_text(json.dumps({"model": mid}), "utf-8")
            os.replace(part, self.data / "engine.json")
        except OSError:
            pass

    def _note_pid(self, pid):
        try:
            if pid:
                (self.data / "engine.pid").write_text(str(pid))
            else:
                (self.data / "engine.pid").unlink(missing_ok=True)
        except OSError:
            pass

    def _clean_up(self):
        """After a crash of the app the engine may still be running and holding the memory. Stop it, if it really is ours."""
        if osbits.WINDOWS:
            return  # see stop_when_i_stop
        try:
            pid = int((self.data / "engine.pid").read_text())
            said = subprocess.run(["ps", "-ww", "-o", "command=", "-p", str(pid)], capture_output=True, text=True, timeout=5).stdout
            if said.startswith(str(self.program) + " "):
                os.kill(pid, signal.SIGTERM)
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        self._note_pid(None)
