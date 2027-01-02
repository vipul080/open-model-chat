"""Puts together what every version of the app has inside: the app itself, Python and the model engine.

    python desktop/parts.py SYSTEM FOLDER      SYSTEM: windows-x64, linux-x64 or linux-arm64; mac-arm64 gets only the engine (see mac/build.sh)

Python and the engine are downloaded from their makers' GitHub pages and checked against the checksums below.
"""
import fnmatch
import hashlib
import io
import os
import shutil
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY, PYDAY = "3.13.18", "20261215"  # https://github.com/astral-sh/python-build-standalone
LLAMA = "b13895"                   # https://github.com/ggml-org/llama.cpp; engine.py lists the model types of this version
PYTHON = {"windows-x64": ("x86_64-pc-windows-msvc", "8eeb270d51cc9cd544cb6c314719f170b251859b61016ec7915494d016ef5932"),
          "linux-x64": ("x86_64-unknown-linux-gnu", "ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7"),
          "linux-arm64": ("aarch64-unknown-linux-gnu", "6ba18019c976442543df14609e3c8d32943a85dff417900cea3fc9290a61748d")}
ENGINE = {"windows-x64": ("win-vulkan-x64.zip", "6ac73346eb5f5f1b561ea5e15e33f1db6199ea00d85c093d8ba399024a752c40"),
          "linux-x64": ("ubuntu-vulkan-x64.tar.gz", "f17b1e82308365ed0a097a7737816b80e0fde820843edd4412f9ae25b11dee75"),
          "linux-arm64": ("ubuntu-vulkan-arm64.tar.gz", "2e27a8378ecd39221058e6ddb20d53bc8bdb7a0bc465f4a3ee4bcbb22b56cd26"),
          "mac-arm64": ("macos-arm64.tar.gz", "64fbdb46d3868fc7782ecd2f1e4e17d6002773afa1a6c900b7d7fef910c90fc1")}
FILES = ["app.py", "engine.py", "github.py", "hub.py", "osbits.py", "pictures.py", "servers.py", "LICENSE"]
# parts of Python an app like this never uses
SKIP = ["include/*", "share/*", "libs/*", "tcl/*", "*/__pycache__/*", "*/test/*", "*/idlelib/*", "*/tkinter/*", "*/turtledemo/*", "*/ensurepip/*", "*/config-3*", "*/site-packages/*", "Scripts/*",
        "lib/tcl*", "lib/tk*", "lib/itcl*", "lib/thread*", "lib/libtcl*", "lib/libtk*", "lib/pkgconfig/*", "*/_tkinter*", "*/_test*", "DLLs/tcl*", "DLLs/tk*", "bin/pip*", "bin/idle*", "bin/pydoc*", "bin/2to3*", "bin/*-config", "*.pdb"]


def get(url, checksum):
    for left in (2, 1, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "open-model-chat"}), timeout=120) as r:
                data = r.read()
            break
        except OSError:
            if not left:
                raise
    if hashlib.sha256(data).hexdigest() != checksum:
        sys.exit(f"{url} isn't the file it should be.")
    print(f"{url.split('/')[-1]}: {len(data) / 1e6:.0f} MB, checksum right", flush=True)
    return data


def unpack(data, to, keep):
    """keep(path without the first folder) -> where it goes in `to`, or None."""
    to.mkdir(parents=True)
    if data[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for i in z.infolist():
                name = None if i.is_dir() else keep(i.filename)
                if name:
                    (to / name).parent.mkdir(parents=True, exist_ok=True)
                    (to / name).write_bytes(z.read(i))
        return
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        chosen = []
        for m in t.getmembers():
            name = None if m.isdir() else keep(m.name.removeprefix("./").split("/", 1)[-1])
            if name:
                chosen.append(m.replace(name=name, deep=False))
        t.extractall(to, chosen, filter="data")


def engine_part(system):
    """Only the server and the libraries it uses, out of everything in the download."""
    def keep(path):
        name = path.split("/")[-1]
        if name in ("llama-server", "llama-server.exe") or "LICENSE" in name.upper() or name.endswith((".dll", ".metal")) or ".so" in name or name.endswith(".dylib"):
            return name
    return keep


def main(system, out):
    out = Path(out)
    if system.startswith("mac"):
        name, checksum = ENGINE[system]
        return unpack(get(f"https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA}/llama-{LLAMA}-bin-{name}", checksum), out, engine_part(system))
    app = out / "app"
    (app / "web").mkdir(parents=True)
    for f in FILES:
        shutil.copy(ROOT / f, app / f)
    shutil.copy(ROOT / "desktop" / "launcher.py", app / "launcher.py")
    if not (ROOT / "web" / "dist" / "index.html").is_file():
        sys.exit("Build the page first: cd web, npm ci, npm run build")
    shutil.copytree(ROOT / "web" / "dist", app / "web" / "dist")
    name, checksum = ENGINE[system]
    unpack(get(f"https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA}/llama-{LLAMA}-bin-{name}", checksum), app / "engine", engine_part(system))
    if system in PYTHON:
        name, checksum = PYTHON[system]
        unpack(get(f"https://github.com/astral-sh/python-build-standalone/releases/download/{PYDAY}/cpython-{PY}%2B{PYDAY}-{name}-install_only_stripped.tar.gz", checksum), out / "python",
               lambda p: None if any(fnmatch.fnmatchcase(p, s) for s in SKIP) else p)
    for f in (app / "engine").iterdir():
        if f.name == "llama-server":
            f.chmod(0o755)
    size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file() and not f.is_symlink())
    print(f"{system}: {size / 1e6:.0f} MB in {out}; engine: {', '.join(sorted(os.listdir(app / 'engine')))}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
