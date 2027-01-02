"""Which model server the app talks to, when that is chosen in the app instead of with --backend.

Looks for the usual servers on this computer and remembers the choice in a settings file.
"""
import json
import os
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

KNOWN = [("Ollama", "http://127.0.0.1:11434/v1"), ("LM Studio", "http://127.0.0.1:1234/v1"), ("llama.cpp or MLX", "http://127.0.0.1:8080/v1"),
         ("vLLM", "http://127.0.0.1:8000/v1"), ("Jan", "http://127.0.0.1:1337/v1")]


class ServerError(Exception):
    pass


def tidy(url) -> str:
    """A full address from what someone typed: 'localhost:1234' -> 'http://localhost:1234/v1'."""
    url = str(url or "").strip().rstrip("/")
    if "://" not in url:
        url = "http://" + url
    try:
        u = urlsplit(url)
        fine = u.scheme in ("http", "https") and u.hostname and u.port != 0 and not (u.username or u.password or u.query or u.fragment)
    except ValueError:
        fine = False
    if not fine or len(url) > 500:
        raise ServerError("That isn't a web address. It looks like http://127.0.0.1:1234")
    path = u.path.replace("/chat/completions", "").replace("/models", "").rstrip("/")
    return f"{u.scheme}://{u.netloc}{path or '/v1'}"


def models(url, key="", timeout=5):
    """The models a server offers."""
    req = urllib.request.Request(url + "/models", headers={"Authorization": f"Bearer {key}"} if key else {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return [str(m["id"]) for m in json.loads(r.read(5_000_000))["data"] or []]
    except urllib.error.HTTPError as e:
        raise ServerError("This server wants a key, or didn't accept this one." if e.code in (401, 403) else f"This address answers, but not like a model server (error {e.code}).")
    except (OSError, ValueError) as e:
        raise ServerError("Nothing answers at this address. Is the server running?" if isinstance(e, OSError) else "This address answers, but not like a model server.")
    except (KeyError, TypeError):
        raise ServerError("This address answers, but not like a model server.")


class Servers:
    def __init__(self, file: Path, cfg: dict):
        self.file, self.cfg, self.lock, self.looked = file, cfg, threading.Lock(), 0.0
        self.settled = False  # one was found and is used, without anyone choosing it
        try:
            d = json.loads(file.read_text("utf-8"))
            self.chosen = {"url": tidy(d["backend"]), "key": str(d.get("api_key") or "")}
            cfg.update(base_url=self.chosen["url"], api_key=self.chosen["key"])
        except (OSError, ValueError, KeyError, TypeError, ServerError):
            self.chosen = None

    def find(self):
        def one(k):
            try:
                return {"name": k[0], "url": k[1], "models": models(k[1], timeout=2)}
            except ServerError:
                return None
        with ThreadPoolExecutor(len(KNOWN)) as pool:
            return [x for x in pool.map(one, KNOWN) if x]

    def settle(self) -> bool:
        """Nobody chose a server yet: use the first one that has a model. True if that changed something."""
        with self.lock:
            if self.chosen or time.time() - self.looked < 3:
                return False
            self.looked = time.time()
            found = next((s for s in self.find() if s["models"]), None)
            self.settled = bool(found)
            if not found or found["url"] == self.cfg["base_url"]:
                return False
            self.cfg.update(base_url=found["url"], api_key="", model="")
            return True

    def choose(self, url, key=""):
        url, key = tidy(url), str(key or "").strip()
        if "\n" in key or "\r" in key or len(key) > 1000:
            raise ServerError("That key can't be right.")
        models(url, key)
        with self.lock:
            self.chosen = {"url": url, "key": key}
            self.cfg.update(base_url=url, api_key=key, model="")
            self.file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            part = self.file.with_name(self.file.name + ".part")
            with os.fdopen(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
                json.dump({"backend": url, "api_key": key}, f)
            os.replace(part, self.file)

    def status(self):
        return {"found": self.find(), "url": self.cfg["base_url"], "known": any(u == self.cfg["base_url"] for _, u in KNOWN), "key": bool(self.cfg["api_key"])}
