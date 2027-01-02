"""Find models on Hugging Face, say whether they should run on this computer, and download them.

Used by app.py. Only data files are ever downloaded (weights, settings, tokenizers), never programs, and each one
is checked against the checksum Hugging Face publishes before it gets its real name.
"""
import hashlib
import json
import os
import platform
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import osbits

SITE = os.environ.get("OMC_HUB", "https://huggingface.co").rstrip("/")
AGENT = {"User-Agent": "open-model-chat"}
GB = 1e9
SPARE_DISK = 5 * GB      # never fill the disk beyond this
STATE = ".open-model-chat-downloads.json"
REPO = re.compile(r"[A-Za-z0-9][\w.-]{0,95}/[A-Za-z0-9][\w.-]{0,95}")
SAFE_FILES = (".gguf", ".safetensors", ".json", ".txt", ".jinja", ".model", ".tiktoken")
EXTRA = re.compile(r"(^|[-_/.])(mmproj|mtp|dflash\d*|draft|imatrix|lora|engram|ple|assistant|vocab)([-_/.]|$)", re.I)
SPLIT = re.compile(r"-(\d{5})-of-(\d{5})$")
QUANT = re.compile(r"((?:[A-Z]{2,4}\d?-)*(?i:I?Q\d[A-Z0-9_]*|BF16|F16|F32|NVFP4|MXFP[48]|FP8))$")
NOT_CHAT = {"text-to-image", "image-to-image", "text-to-video", "image-to-video", "text-to-speech", "text-to-audio", "feature-extraction",
            "sentence-similarity", "automatic-speech-recognition", "text-ranking", "image-to-3d", "text-to-3d", "audio-to-audio", "text-classification"}
# What the Splash engine serves: model type -> parameter counts in billions (from, to). GGUF names first, then MLX ones.
SPLASH = {"qwen4exp": [(50, 60), (170, 185)], "qwen35": [(26, 29)], "qwen35moe": [(33, 37), (118, 126)], "muse-glimmer": [(27, 31)],
          "inkling2_loop": [(25, 28)], "nemochonk": [(90, 100)], "flint": [(38, 42)]}
SPLASH.update({"qwen4_moe": SPLASH["qwen4exp"], "qwen3_5": SPLASH["qwen35"], "qwen3_5_moe": SPLASH["qwen35moe"], "muse_glimmer": SPLASH["muse-glimmer"]})
# First models to suggest, from big to small; the first one that runs well here is shown.
STARTERS = [("recommended", "Good at most things: questions, writing, coding.",
             ["unsloth/Qwen3.6-35B-A3B-GGUF", "unsloth/Qwen3.5-9B-GGUF", "unsloth/Qwen3.5-4B-GGUF", "unsloth/Qwen3.5-2B-GGUF", "unsloth/Qwen3.5-0.8B-GGUF"]),
            ("uncensored", "Answers without refusing.",
             ["HauhauCS/Qwen3.6-35B-A3B-Uncensored-HauhauCS-Aggressive", "HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive",
              "HauhauCS/Qwen3.5-4B-Uncensored-HauhauCS-Aggressive", "HauhauCS/Qwen3.5-2B-Uncensored-HauhauCS-Aggressive"])]
STARTER_SIZES = ["Q4_K_M", "Q4_K_P", "Q4_K_XL", "Q4_K_S", "IQ4_XS", "IQ4_M"]
MIXTURE = re.compile(r"moe|qwen4exp|inkling2|nemochonk|mixtral|deepseek", re.I)


class HubError(Exception):
    """A problem to show to the person."""


# ---------- asking Hugging Face ----------
_CACHE, _CACHE_LOCK = {}, threading.Lock()


def get_json(path, keep=600):
    with _CACHE_LOCK:
        hit = _CACHE.get(path)
    if hit and time.time() - hit[0] < keep:
        return hit[1]
    try:
        with urllib.request.urlopen(urllib.request.Request(SITE + path, headers=AGENT), timeout=20) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        raise HubError({401: "That model wasn't found, or it's private.", 404: "That model wasn't found.",
                        429: "Hugging Face is asking to slow down. Wait a few minutes, then try again."}.get(e.code, f"Hugging Face had a problem ({e.code}). Try again in a moment."))
    except (OSError, ValueError):
        raise HubError("Hugging Face can't be reached. Check your internet connection.")
    with _CACHE_LOCK:
        if len(_CACHE) > 400:
            for k in sorted(_CACHE, key=lambda k: _CACHE[k][0])[:200]:
                del _CACHE[k]
        _CACHE[path] = (time.time(), data)
    return data


def safe_name(path):
    parts = path.split("/")
    return (path.lower().endswith(SAFE_FILES) and "\\" not in path and "\0" not in path
            and all(p and not p.startswith(".") for p in parts))


def options(info):
    """The versions of a model you can choose from: [{key, label, files: [{path, size, sha256, blob}], size}]."""
    files = [{"path": s["rfilename"], "size": s.get("size") or 0, "sha256": (s.get("lfs") or {}).get("sha256"), "blob": s.get("blobId")}
             for s in info.get("siblings") or [] if safe_name(s.get("rfilename", ""))]
    found, name = [], info["id"].split("/")[1]
    sets = {}
    for f in files:
        if f["path"].lower().endswith(".gguf") and not EXTRA.search(f["path"]):
            stem = f["path"][:-5]
            m = SPLIT.search(stem)
            sets.setdefault(stem[:m.start()] if m else stem, []).append((int(m[1]), int(m[2]), f) if m else (1, 1, f))
    for key, parts in sets.items():
        parts.sort(key=lambda p: p[0])
        if [p[0] for p in parts] != list(range(1, parts[0][1] + 1)):
            continue  # a piece is missing, or there are two versions under one name
        stem = key.split("/")[-1]
        q = QUANT.search(stem)
        found.append({"key": key, "label": q[1] if q else stem[-48:], "files": [p[2] for p in parts], "folder": stem})
    if not found and "mlx" in (info.get("tags") or []):
        top = [f for f in files if "/" not in f["path"]]
        if any(f["path"].endswith(".safetensors") for f in top) and any(f["path"] == "config.json" for f in top):
            bits = re.search(r"(\d+(?:\.\d+)?-?bit|oQ\w+|MXFP\d|NVFP4|BF16|FP16)", name, re.I)
            found.append({"key": "mlx", "label": bits[1] if bits else "MLX", "files": top, "folder": name})
    for o in found:
        o["size"] = sum(f["size"] for f in o["files"])
        o["eyes"] = eyes_for(files, o["files"][0]["path"]) if o["key"] != "mlx" else None
    return sorted((o for o in found if o["size"]), key=lambda o: o["size"])


def eyes_for(files, model):
    """The file that lets this model see pictures, if its page has one. All kinds work the same; the smaller formats are as good."""
    place = model.rpartition("/")[0]
    fit = [f for f in files if "mmproj" in f["path"].lower() and f["path"].lower().endswith(".gguf") and f["path"].rpartition("/")[0] in (place, "") and 0 < f["size"] < 4 * GB]
    best = [r"(?<![b\d])f16", r"bf16", r"q8", r"f32"]
    return min(fit, key=lambda f: (next((i for i, b in enumerate(best) if re.search(b, f["path"], re.I)), 9), f["path"].rpartition("/")[0] != place, len(f["path"])), default=None)


# ---------- this computer ----------
def computer(gpus=()):
    """Memory, and how much of it a model can have. On a Mac its normal limit is used, even if it's raised until the next restart.
    gpus: [(name, bytes)] from the built-in engine. Elsewhere a model can also sit in the graphics card's own memory."""
    ram = osbits.memory()
    share = (2 / 3 if ram <= 36 * 1024 ** 3 else 3 / 4) if osbits.MAC and platform.machine() == "arm64" else 0.75
    room, name = int(ram * share), osbits.chip()
    if gpus and not osbits.MAC:
        big = max(gpus, key=lambda g: g[1])
        room, name = max(room, int(big[1] * 0.92)), f"{name} · {big[0]}"
    return {"name": name, "ram": ram, "room": room, "slow": not osbits.MAC and not gpus}


def supported(engine, arch, params, kind):
    """Can the model server load this type? -> (yes | no | unknown, why)"""
    if kind in NOT_CHAT:
        return "no", "This isn't a chat model."
    if engine == "built-in":
        if arch == "mlx":
            return "no", "This is in Apple's MLX format. Look for a GGUF version instead."
        from engine import TYPES
        return (("yes", "The engine in this app can run this type.") if arch in TYPES else ("no", "The engine in this app can't run this type of model.") if arch
                else ("unknown", "The page doesn't say what type of model this is, so it may not run."))
    if engine != "splash":
        return "unknown", "Check that your model server can load this type."
    if not arch:
        return "unknown", "The page doesn't say what type of model this is, so Splash may not load it."
    sizes = SPLASH.get(arch)
    if sizes and (params < 1e9 or any(a <= params / 1e9 <= b for a, b in sizes)):
        return "yes", "Your engine, Splash, can load this type."
    other = " llama.cpp, which is also on this computer, may run it." if shutil.which("llama-server") else ""
    return "no", ("Splash can't load this size of the model." if sizes else "Your engine, Splash, can't load this type of model.") + other


def fit(option, pc, engine, arch, name, params):
    """Will this version fit in memory? -> (good | tight | big, why). An estimate from the file sizes."""
    main, table = option["size"], 0
    if arch in ("qwen4exp", "qwen4_moe") and params < 70e9 and main > 15 * GB:  # its word table stays on the disk
        table = option["files"][-1]["size"] if len(option["files"]) == 2 else 11.5 * GB if main < 42 * GB else 15.4 * GB
        main -= table
    mixture = bool(MIXTURE.search(arch or "")) or bool(re.search(r"(?<![a-z0-9])a\d+(\.\d+)?b(?![a-z0-9])", name, re.I))
    room = pc["room"] - 1.5 * GB  # space for the chat itself
    if room <= 0:
        return "unknown", "This computer's memory couldn't be read."
    if main <= room:
        slow = not mixture and main > (3 if pc.get("slow") else 8) * GB
        return "good", "Fits in memory." + (" This computer has no graphics chip the engine can use, so expect it to be slow." if slow and pc.get("slow") else " It uses all of itself for every word, so expect it to be slow for its size." if slow else "")
    held = room / main
    if mixture and engine == "splash":
        pct = f"About {int(held * 100)}% fits in memory. The rest is read from the SSD"
        if held >= 0.85:
            return "good", pct + ", which costs little speed."
        if held >= 0.4:
            return "tight", pct + ", so it will be slower."
        return "big", "Too little of it fits in memory to be usable."
    if main <= pc["room"]:
        return "tight", "It would take nearly all the memory a model can have here, so long chats may not fit."
    return "big", f"It needs about {main / GB + 1.5:.0f} GB of memory, and a model can have about {pc['room'] / GB:.0f} GB here."


class Hub:
    def __init__(self, folder: Path, engine):
        self.folder, self.engine, self.lock = folder, engine, threading.RLock()
        self.pc, self.turn, self.jobs, self.stops = computer(), threading.Semaphore(1), [], {}
        self.on_done = lambda job: None
        self.gpus = lambda: ()  # the built-in engine knows these; asking takes a second the first time
        try:
            for j in json.loads((folder / STATE).read_text()):
                if j["state"] in ("queued", "downloading", "checking"):
                    j.update(state="paused", speed=0)
                self.jobs.append(j)
        except (OSError, ValueError, KeyError, TypeError):
            self.jobs = []

    # ---------- search ----------
    def search(self, text, sort="downloads", form="gguf"):
        text = text.strip()[:200]
        link = re.fullmatch(r"(?:https?://)?(?:www\.)?huggingface\.co/([^/\s]+/[^/\s?#]+).*", text)
        text = link[1] if link else text
        engine = self.engine()
        if REPO.fullmatch(text) and link:
            ids = [text]
        else:
            q = [("search", text), ("filter", "mlx" if form == "mlx" else "gguf"), ("limit", "20"), ("direction", "-1"),
                 ("sort", sort if sort in ("downloads", "likes", "lastModified", "trendingScore") else "downloads")]
            ids = [m["id"] for m in get_json("/api/models?" + urllib.parse.urlencode(q)) if REPO.fullmatch(m.get("id", ""))]
        have, problems = self.installed(), []

        def one(repo):
            try:
                return self.describe(repo, engine, have)
            except HubError as e:
                problems.append(e)
        with ThreadPoolExecutor(8) as pool:
            rows = [r for r in pool.map(one, ids) if r]
        if ids and not rows and problems:
            raise problems[0]
        return {"models": [r for r in rows if r["options"] or link], "engine": engine, "missing": len(problems), **self.about()}

    def info(self, repo):
        if not REPO.fullmatch(repo) or ".." in repo:
            raise HubError("That isn't a model name.")
        return get_json(f"/api/models/{repo}?blobs=true", 1800)

    def describe(self, repo, engine, have):
        d = self.info(repo)
        gguf, config = d.get("gguf") or {}, d.get("config") or {}
        arch = gguf.get("architecture") or config.get("model_type") or ""
        params = gguf.get("total") or (d.get("safetensors") or {}).get("total") or 0
        every, out, best = options(d), [], None
        can, why = supported(engine, "mlx" if engine == "built-in" and every and every[0]["key"] == "mlx" else arch, params, d.get("pipeline_tag"))
        for o in every:
            eyes = o["eyes"] if engine == "built-in" else None
            state, note = fit({**o, "size": o["size"] + (eyes["size"] if eyes else 0)}, self.pc, engine, arch, repo, params)
            names = {(f["path"].split("/")[-1], f["size"]) for f in o["files"]}
            out.append({"key": o["key"], "label": o["label"], "size": o["size"] + (eyes["size"] if eyes else 0), "main": o["size"], "sees": bool(eyes), "fit": state, "note": note, "file": o["files"][0]["path"].split("/")[-1],
                        "have": any(names <= h for h in have)})
            if state == "good":
                best = o["key"]  # sorted by size: the largest that runs well
        if not best:
            best = next((o["key"] for o in out if o["fit"] == "tight"), None)
        fits = {o["fit"] for o in out}
        return {"id": repo, "downloads": d.get("downloads") or 0, "likes": d.get("likes") or 0, "updated": d.get("lastModified") or "", "gated": bool(d.get("gated")),
                "license": next((t[8:] for t in d.get("tags") or [] if t.startswith("license:")), ""), "params": params if params > 1e9 or len(out) < 2 else 0,
                "support": can, "why": why, "options": out, "best": best if can != "no" else None,
                "fit": next((f for f in ("good", "tight", "big") if f in fits), "unknown")}

    def installed(self):
        """The model files in the models folder, one set of (name, size) for each folder."""
        found = []
        try:
            folders = [self.folder] + [p for p in self.folder.iterdir() if p.is_dir() and not p.name.startswith(".")]
        except OSError:
            return found
        for p in folders:
            try:
                files = {(f.name, f.stat().st_size) for f in os.scandir(p) if f.is_file() and f.name.lower().endswith(SAFE_FILES)}
            except OSError:
                continue
            if files:
                found.append(files)
        return found

    def starters(self):
        """A good first model for this computer, and one without refusals: [{kind, text, id, option: the version to get}]."""
        self.pc = computer(self.gpus())
        have, engine = self.installed(), self.engine()

        def one(repo):
            try:
                return self.describe(repo, engine, have)
            except HubError:
                return None
        with ThreadPoolExecutor(8) as pool:
            known = dict(zip([r for _, _, rs in STARTERS for r in rs], pool.map(one, [r for _, _, rs in STARTERS for r in rs])))
        if not any(known.values()):
            raise HubError("Hugging Face can't be reached. Check your internet connection.")
        found = []
        for kind, text, repos in STARTERS:
            for m in (known[r] for r in repos):
                if not m or m["support"] == "no" or m["gated"]:
                    continue
                o = next((o for want in STARTER_SIZES for o in m["options"] if want == o["label"].upper().split("-")[-1] and o["fit"] == "good"), None)
                if o and not (self.pc.get("slow") and o["size"] > 3.2 * GB and not MIXTURE.search(m["id"] + ("moe" if "-A3B" in m["id"] or "-A4B" in m["id"] else ""))):
                    found.append({"kind": kind, "text": text, "id": m["id"], "option": o})
                    break
        return found

    # ---------- downloads ----------
    def about(self):
        at = self.folder
        while not at.exists():
            at = at.parent
        return {"free": shutil.disk_usage(at).free, "folder": str(self.folder), "computer": self.pc}

    def status(self):
        with self.lock:
            jobs = [{k: j.get(k) for k in ("id", "repo", "label", "size", "got", "speed", "state", "error", "folder")} for j in self.jobs]
        return {"jobs": jobs, **self.about()}

    def _save(self):
        with self.lock:
            try:
                self.folder.mkdir(parents=True, exist_ok=True)
                tmp = self.folder / (STATE + ".new")
                tmp.write_text(json.dumps(self.jobs))
                os.replace(tmp, self.folder / STATE)
            except OSError:
                pass

    def job(self, jid):
        for j in self.jobs:
            if j["id"] == jid:
                return j
        raise HubError("That download is no longer in the list.")

    def download(self, repo, key):
        d = self.info(repo)
        if d.get("gated"):
            raise HubError("This model needs you to accept its terms on Hugging Face first, so it can't be downloaded here.")
        o = next((o for o in options(d) if o["key"] == key), None)
        if not o or not re.fullmatch(r"[0-9a-f]{40}", d.get("sha") or ""):
            raise HubError("That version is no longer there. Search again.")
        if o["eyes"] and self.engine() == "built-in":
            o.update(files=[*o["files"], o["eyes"]], size=o["size"] + o["eyes"]["size"])
        with self.lock:
            if any(j["repo"] == repo and j["key"] == key and j["state"] != "done" for j in self.jobs):
                raise HubError("That version is already in your downloads.")
            waiting = sum(j["size"] - j["got"] for j in self.jobs if j["state"] in ("queued", "downloading"))
            self.room(o["size"] + waiting)
            name = re.sub(r"[^\w.-]", "-", o["folder"]).strip(".-") or "model"
            used = {j["folder"] for j in self.jobs}
            target = next(p for p in (self.folder / (name + end) for end in ["", "-" + repo.split("/")[0]] + [f"-{n}" for n in range(2, 99)])
                          if str(p) not in used and not p.exists())
            job = {"id": uuid.uuid4().hex[:12], "repo": repo, "key": key, "label": o["label"], "sha": d["sha"], "size": o["size"], "got": 0, "speed": 0,
                   "state": "queued", "error": "", "folder": str(target), "files": o["files"]}
            self.jobs.insert(0, job)
            self._start(job)
        return job["id"]

    def room(self, need):
        free = self.about()["free"]
        if need > free - SPARE_DISK:
            raise HubError(f"Not enough disk space: this needs {need / GB:.1f} GB and {free / GB:.0f} GB is free. 5 GB is always kept free.")

    def _start(self, job):
        job.update(state="queued", error="", speed=0)
        stop = self.stops[job["id"]] = threading.Event()
        self._save()
        threading.Thread(target=self._run, args=(job, stop), daemon=True).start()

    def resume(self, jid):
        with self.lock:
            j = self.job(jid)
            if j["state"] in ("paused", "failed"):
                self.room(j["size"] - j["got"])
                self._start(j)

    def pause(self, jid):
        with self.lock:
            j = self.job(jid)
            if j["state"] in ("queued", "downloading", "checking"):
                self.stops[jid].set()
                j.update(state="paused", speed=0)
                self._save()

    def remove(self, jid):
        """Take a download off the list. If it isn't finished, what it downloaded so far goes too; finished models are never touched."""
        with self.lock:
            j = self.job(jid)
            if jid in self.stops:
                self.stops[jid].set()
            self.jobs.remove(j)
            self._save()
        if j["state"] != "done":
            with j_lock(j):  # wait until its thread has let go of the files
                folder = Path(j["folder"])
                for f in j["files"]:
                    p = folder / f["path"].split("/")[-1]
                    p.with_name(p.name + ".part").unlink(missing_ok=True)
                    if f.get("made"):
                        p.unlink(missing_ok=True)
                try:
                    folder.rmdir()  # only if it's empty
                except OSError:
                    pass

    def gone(self, folder):
        """A model was deleted: take its finished download off the list."""
        with self.lock:
            self.jobs = [j for j in self.jobs if not (j["state"] == "done" and j["folder"] == folder and not os.path.isdir(folder))]
            self._save()

    def reveal(self, jid):
        folder = self.job(jid)["folder"]
        if not os.path.isdir(folder):
            raise HubError("That folder is no longer there.")
        osbits.reveal(folder)

    def _run(self, job, stop):
        awake = None
        with j_lock(job):
            while not self.turn.acquire(timeout=0.3):  # one at a time, so each gets the full speed
                if stop.is_set():
                    return
            try:
                if stop.is_set():
                    return
                job["state"] = "downloading"
                awake = osbits.stay_awake()
                folder = Path(job["folder"])
                folder.mkdir(parents=True, exist_ok=True)
                before = 0
                for f in job["files"]:
                    if not self._file(job, f, folder / f["path"].split("/")[-1], before, stop):
                        return
                    before += f["size"]
                    job["got"] = before
                    self._save()
                job.update(state="done", speed=0, got=job["size"])
                threading.Thread(target=self.on_done, args=(job,), daemon=True).start()
            except HubError as e:
                if not stop.is_set():
                    job.update(state="failed", error=str(e), speed=0)
            except Exception as e:
                if not stop.is_set():
                    job.update(state="failed", error=f"The download stopped ({getattr(e, 'strerror', None) or e}).", speed=0)
            finally:
                if awake:
                    awake()
                self.turn.release()
                self._save()

    def _file(self, job, f, target, before, stop):
        """Get one file, going on from where it stopped. True when it's there and checked; False if it was paused."""
        size, part = f["size"], target.with_name(target.name + ".part")
        if f.get("made") and target.is_file() and target.stat().st_size == size:
            return True
        if target.exists():
            raise HubError(f"{target.name} is already in that folder, so it wasn't replaced.")
        if f["sha256"] and size > GB and not part.exists() and self._same(job, f, target, stop):
            return True
        tries, url = 0, f"{SITE}/{job['repo']}/resolve/{job['sha']}/{urllib.parse.quote(f['path'])}"
        while True:
            have = part.stat().st_size if part.exists() else 0
            if have > size:
                part.unlink()
                have = 0
            if have == size and part.exists():
                break
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={**AGENT, **({"Range": f"bytes={have}-"} if have else {})}), timeout=40) as r:
                    if have and r.status != 206:
                        have = 0
                    with open(part, "ab" if have else "wb") as out:
                        mark, at = have, time.time()
                        while have < size:
                            if stop.is_set():
                                return False
                            chunk = r.read(min(1 << 20, size - have))
                            if not chunk:
                                raise ConnectionError("cut off")
                            out.write(chunk)
                            have += len(chunk)
                            job["got"], tries = before + have, 0
                            if time.time() - at >= 1:
                                now = (have - mark) / (time.time() - at)
                                job["speed"] = int(now if not job["speed"] else 0.7 * job["speed"] + 0.3 * now)
                                mark, at = have, time.time()
                                if shutil.disk_usage(target.parent).free < SPARE_DISK / 2:
                                    raise HubError("The disk is nearly full, so the download stopped. Free some space, then press Resume.")
                    if not size:
                        break
            except urllib.error.HTTPError as e:
                if e.code in (401, 403, 404, 410):
                    raise HubError("Hugging Face refused this file. It may have been removed or need a sign-in.")
                tries += 1
            except HubError:
                raise
            except OSError as e:
                if getattr(e, "errno", None) == 28:
                    raise HubError("The disk is full. Free some space, then press Resume.")
                tries += 1
            except Exception:  # a broken reply
                tries += 1
            if tries:
                job["speed"] = 0
                if tries > 8:
                    raise HubError("The connection keeps dropping. Press Resume to go on from here.")
                if stop.wait(min(30, 2 ** tries)):
                    return False
        job.update(state="checking", speed=0)
        good = self._check(part, f, stop)
        if good is None:
            return False
        if not good:
            part.unlink(missing_ok=True)
            job["got"] = before
            raise HubError(f"{target.name} arrived damaged and was removed. Press Resume to get it again.")
        os.replace(part, target)
        f["made"] = True
        job["state"] = "downloading"
        return True

    def _check(self, path, f, stop):
        """Does the file match its published checksum? None if it was interrupted."""
        if f["sha256"]:
            h, want = hashlib.sha256(), f["sha256"]
        elif f["blob"]:
            h, want = hashlib.sha1(b"blob %d\0" % f["size"]), f["blob"]
        else:
            return path.stat().st_size == f["size"]
        with open(path, "rb") as r:
            while True:
                b = r.read(1 << 23)
                if not b:
                    return h.hexdigest() == want
                if stop.is_set():
                    return None
                h.update(b)

    def _same(self, job, f, target, stop):
        """Versions of a model often share a big file. If it's already on this computer, use it again: no download, no extra space."""
        try:
            for folder in self.folder.iterdir():
                if folder == target.parent or folder.name.startswith(".") or not folder.is_dir():
                    continue
                for p in folder.iterdir():
                    if p.suffix == target.suffix and not p.is_symlink() and p.is_file() and p.stat().st_size == f["size"]:
                        job["state"] = "checking"
                        if self._check(p, f, stop):
                            os.link(p, target)
                            f["made"] = True
                            job["state"] = "downloading"
                            return True
        except OSError:
            pass
        job["state"] = "downloading" if not stop.is_set() else job["state"]
        return False


_JOB_LOCKS = {}


def j_lock(job):
    return _JOB_LOCKS.setdefault(job["id"], threading.Lock())
