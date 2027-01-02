"""The Windows and Linux app: starts app.py and shows its page in a window of its own, made by Edge, Chrome or a browser like them.
Closing that window stops everything. Without such a browser (often on Linux) the page opens in the normal one instead.

    launcher.py                open the app (a second time: open another window)
    launcher.py --quit         stop it
    launcher.py --self-test    start it with an empty folder, check it, say what was found
"""
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE if (HERE / "app.py").is_file() else HERE.parent
sys.path.insert(0, str(APP))
import osbits  # noqa: E402

NAME, TEST = "Open Model Chat", "--self-test" in sys.argv
PORT = int(os.environ.get("OMC_APP_PORT") or (18799 if TEST else 18765))
HOME = f"http://127.0.0.1:{PORT}/"
AWAY = 10 * 60  # seconds without a page until the app stops, when it can't see the window close


def data_folder():
    if TEST:
        return Path(tempfile.mkdtemp(prefix="omc-self-test-"))
    if osbits.WINDOWS:
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / NAME
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "open-model-chat"


DATA = data_folder()


def tell(text):
    """Show a problem; there is no terminal to print it in."""
    print(text, flush=True)
    if TEST:
        return
    if osbits.WINDOWS:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, NAME, 0x30)
        return
    for cmd in (["zenity", "--error", "--no-markup", "--title", NAME, "--text", text], ["kdialog", "--title", NAME, "--error", text], ["notify-send", NAME, text]):
        if shutil.which(cmd[0]):
            subprocess.run(cmd, check=False)
            return


def ask(path="api/app", timeout=3):
    with urllib.request.urlopen(HOME + path, timeout=timeout) as r:
        return json.loads(r.read())


def running():
    try:
        return ask().get("app") == "open-model-chat"
    except (OSError, ValueError, AttributeError):
        return False


# ---------- the window ----------
def browser():
    """(program, where it may keep its files): a browser that can show a page as an app. None if there isn't one."""
    if osbits.WINDOWS:
        import winreg
        for exe in ("msedge.exe", "chrome.exe", "brave.exe", "vivaldi.exe"):
            for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
                try:
                    p = winreg.QueryValue(hive, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths" + "\\" + exe).strip('"')
                except OSError:
                    continue
                if os.path.isfile(p):
                    return p, DATA / "window"
        for base in ("ProgramFiles(x86)", "ProgramFiles"):
            p = Path(os.environ.get(base) or "C:/Program Files") / "Microsoft" / "Edge" / "Application" / "msedge.exe"
            if p.is_file():
                return str(p), DATA / "window"
        return None
    for exe in ("google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge-stable", "microsoft-edge", "brave-browser", "vivaldi-stable", "vivaldi"):
        p = shutil.which(exe)
        if p:
            # a snap can't open hidden folders in the home folder, only its own one
            snap = os.path.realpath(p).startswith("/snap/") or os.path.realpath(p) == "/usr/bin/snap" or (Path("/snap/bin") / exe).exists() and p.startswith("/usr/bin/chromium")
            return p, Path.home() / "snap" / "chromium" / "common" / "open-model-chat" if snap else DATA / "window"
    return None


def window_command(found, *more):
    program, keep = found
    return [program, f"--user-data-dir={keep}", "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--disable-sync",
            "--disable-background-timer-throttling", "--disable-features=msSleepingTabs,msEdgeSidebarV2,Translate", *more]


def open_window():
    """The window's program, or None when the normal browser shows the page."""
    found = browser()
    if found:
        try:
            return subprocess.Popen(window_command(found, "--window-size=1180,820", "--class=open-model-chat", f"--app={HOME}"), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, start_new_session=not osbits.WINDOWS)
        except OSError:
            pass
    webbrowser.open(HOME)
    return None


# ---------- the server ----------
def start_server():
    DATA.mkdir(parents=True, exist_ok=True)
    python = Path(sys.executable)
    if osbits.WINDOWS and python.name.lower() == "pythonw.exe":
        python = python.with_name("python.exe")  # pythonw has no output; the black window stays away through QUIET
    space = DATA / "workspace" if TEST else Path.home() / "OpenModelChat-Workspace"
    more = ["--models-dir", str(DATA / "models")] if TEST else []
    with open(DATA / "app.log", "wb") as log:
        # it reads from us until we are gone, and then stops too
        return subprocess.Popen([str(python), "-I", "-B", "-X", "utf8", str(APP / "app.py"), "--app", str(DATA), "--port", str(PORT), "--workspace", str(space), *more],
                                stdin=subprocess.PIPE, stdout=log, stderr=log, cwd=Path.home(), **osbits.QUIET)


def wait_for(server):
    for _ in range(200):
        if server.poll() is not None:
            break
        if running():
            return
        time.sleep(0.15)
    said = (DATA / "app.log").read_text("utf-8", "replace")[-700:]
    stop(server)
    if re.search(r"Address already in use|WinError 100(48|13)", said):
        raise SystemExit(f"Another program is using the connection this app needs (port {PORT}). Close it, then open {NAME} again.")
    raise SystemExit(f"The app's inner part didn't start.\n\n{said}")


def stop(server):
    try:
        server.stdin.close()
    except OSError:
        pass
    try:
        server.wait(12)
    except subprocess.TimeoutExpired:
        osbits.kill_tree(server, now=True) if osbits.WINDOWS else server.kill()


def stay(server, window):
    """Until the window is closed. If that can't be seen, until no page has asked for anything for a while and nothing is being done."""
    opened, quiet = time.monotonic(), 0
    while server.poll() is None:
        time.sleep(1)
        if window and window.poll() is not None:
            if time.monotonic() - opened > 8:
                return
            window = None  # it handed the page to a browser that was already open
        if int(time.monotonic()) % 15:
            continue
        try:
            d = ask()
        except (OSError, ValueError):
            continue
        quiet = quiet + 15 if d["idle"] > 90 and not d["working"] else 0  # counted in turns, so a sleeping laptop doesn't count
        if quiet >= AWAY:
            return
    raise SystemExit("The app's inner part stopped.\n\n" + (DATA / "app.log").read_text("utf-8", "replace")[-700:])


# ---------- checking it ----------
def self_test():
    server, fine = start_server(), {}
    try:
        wait_for(server)
        with urllib.request.urlopen(HOME, timeout=5) as r:
            fine["page"] = b'id="root"' in r.read()
        info = ask("api/info", 20)
        fine["app"], fine["engine"] = info["servers"] and info["can_free"], info.get("engine") is True
        found = browser()
        print("Window by:", found and found[0], "| Computer:", ask("api/hub/downloads", 20)["computer"]["name"])
        if found:
            # the real page in the real browser, without showing it. When it asks for first models, its own code has run and drawn the welcome card
            began = time.monotonic()
            look = subprocess.Popen(window_command((found[0], DATA / "window"), "--headless=new", "--disable-gpu", *([] if osbits.WINDOWS else ["--no-sandbox"]), "--remote-debugging-port=0", HOME),
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **osbits.APART)
            while "/api/hub/starters" not in ask()["seen"] and time.monotonic() - began < 60:
                time.sleep(0.2)
            fine["window"] = "/api/hub/starters" in ask()["seen"]
            print(f"The page was drawn after {time.monotonic() - began:.1f} s; it asked for {ask()['seen']}")
            osbits.kill_tree(look)
        fine["models"] = len(ask("api/hub/starters", 60).get("models", [])) > 0
    finally:
        stop(server)
    fine["stopped"] = server.poll() is not None and not running()
    print(json.dumps(fine))
    osbits.remove_tree(DATA)
    print("SELF-TEST OK" if all(fine.values()) else "SELF-TEST FAILED")
    return 0 if all(fine.values()) else 1


def main():
    if TEST:
        return self_test()
    note = DATA / "launcher.pid"
    if "--quit" in sys.argv:
        try:
            pid, *window = map(int, note.read_text().split())
            if running():
                os.kill(pid, signal.SIGTERM)  # its server notices and stops
                if osbits.WINDOWS and window:  # there, the other one had no time to close its window
                    subprocess.run(["taskkill", "/T", "/F", "/PID", str(window[0])], capture_output=True, **osbits.QUIET)
        except (OSError, ValueError):
            pass
        return 0
    if running():
        open_window()
        return 0
    osbits.login_path()
    server, window = start_server(), None
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        wait_for(server)
        window = open_window()
        note.write_text(f"{os.getpid()} {window.pid if window else ''}")
        stay(server, window)
    finally:
        if window and window.poll() is None:
            osbits.kill_tree(window)
        stop(server)
        note.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit as e:
        if isinstance(e.code, str):
            tell(e.code)
            sys.exit(1)
        raise
    except Exception as e:
        tell(f"{NAME} can't run: {e}")
        sys.exit(1)
