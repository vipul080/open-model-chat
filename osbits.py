"""The few things that work differently on macOS, Linux and Windows: starting and stopping programs, the shell, memory."""
import base64
import os
import platform
import re
import shutil
import signal
import stat
import subprocess
import sys

WINDOWS, MAC = os.name == "nt", sys.platform == "darwin"
NAME = "Windows" if WINDOWS else "macOS" if MAC else "Linux"

# For Popen: a group of its own, so everything it starts can be stopped with it. On Windows also without a black window.
APART = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW} if WINDOWS else {"start_new_session": True}
QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}
if WINDOWS:
    os.environ["NoDefaultCurrentDirectoryInExePath"] = "1"  # never start a git.exe that happens to lie in the current folder


def kill_tree(proc, now=False):
    """Stop a program started with APART and everything it started. Politely first, unless `now`."""
    if WINDOWS:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, stdin=subprocess.DEVNULL, **QUIET)
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL if now else signal.SIGTERM)
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


# ---------- the shell ----------
POWERSHELL = (shutil.which("pwsh") or shutil.which("powershell") or "powershell.exe") if WINDOWS else ""
SHELL = "PowerShell" if WINDOWS else "zsh/bash"
SHELL_HINT = (" Commands run in Windows PowerShell: put ; between commands instead of &&, and use PowerShell or Windows commands, not Linux ones." if WINDOWS else "")


def shell(command):
    """What to start to run a command line."""
    if not WINDOWS:
        return [os.environ.get("SHELL") or "/bin/sh", "-c", command]
    text = ("$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding; $global:LASTEXITCODE = 0\n"
            + command + "\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } } else { exit $LASTEXITCODE }")
    # as text on the command line, quotes and line ends would get lost; as plain output, errors would turn into XML
    return [POWERSHELL, "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-EncodedCommand",
            base64.b64encode(text.encode("utf-16-le")).decode()]


def login_path():
    """Programs started from the Dock or a menu don't get the PATH of a terminal, so npm, git or gh would be missing."""
    if WINDOWS:
        return
    try:
        r = subprocess.run([os.environ.get("SHELL") or "/bin/sh", "-lic", 'printf "\\n<<%s>>" "$PATH"'], capture_output=True, text=True, timeout=8,
                           stdin=subprocess.DEVNULL, start_new_session=True)
        found = re.findall(r"<<(/[^<>]*)>>", r.stdout)
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        found = []
    have = (found[-1] if found else "").split(":") + os.environ.get("PATH", "").split(":") + ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
    os.environ["PATH"] = ":".join(dict.fromkeys(p for p in have if p))


def find_certificates():
    """The Python inside the app looks for the trusted certificates where Debian keeps them. Other kinds of Linux have them elsewhere."""
    if WINDOWS or MAC or os.environ.get("SSL_CERT_FILE"):
        return
    import ssl
    usual = ssl.get_default_verify_paths()
    if usual.cafile or (usual.capath and any(n.endswith(".0") for n in os.listdir(usual.capath))):
        return
    for p in ("/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem", "/etc/ssl/ca-bundle.pem", "/etc/ssl/cert.pem"):
        if os.path.isfile(p):
            os.environ["SSL_CERT_FILE"] = p
            return


# ---------- files ----------
def reveal(folder):
    """Open a folder in Finder, Explorer or the file manager."""
    if WINDOWS:
        os.startfile(folder)
    else:
        subprocess.run(["open" if MAC else "xdg-open", folder], timeout=10, check=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def remove_tree(folder):
    """Remove a folder the app made itself. Git marks its files read-only, which Windows refuses to delete."""
    def again(do, path, _):
        try:
            os.chmod(path, stat.S_IWRITE)
            do(path)
        except OSError:
            pass
    shutil.rmtree(folder, **({"onerror": again} if WINDOWS else {"ignore_errors": True}))


# ---------- this computer ----------
def _sysctl(name):
    try:
        return subprocess.run(["sysctl", "-n", name], capture_output=True, text=True, timeout=5).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def memory():
    """All the memory in this computer, in bytes (0 if that can't be found out)."""
    if WINDOWS:
        import ctypes

        class Status(ctypes.Structure):
            _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [(n, ctypes.c_ulonglong) for n in ("total", "free", "a", "b", "c", "d", "e")]
        s = Status(length=ctypes.sizeof(Status))
        return s.total if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)) else 0
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except (ValueError, OSError, AttributeError):
        return int(_sysctl("hw.memsize") or 0)


def chip():
    """The processor's name."""
    name = ""
    try:
        if MAC:
            name = _sysctl("machdep.cpu.brand_string")
        elif WINDOWS:
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as k:
                name = winreg.QueryValueEx(k, "ProcessorNameString")[0]
        else:
            with open("/proc/cpuinfo", encoding="utf-8", errors="replace") as f:
                name = next((line.split(":", 1)[1] for line in f if line.startswith("model name")), "")
    except OSError:
        pass
    return re.sub(r"\((R|TM)\)|\bCPU\b|@.*$|\s+\d+-Core Processor", "", " ".join(str(name).split())).strip() or platform.machine() or "This computer"


def stop_when_i_stop(proc):
    """Windows only: also when this program crashes, `proc` ends with it. Elsewhere leftovers are stopped at the next start."""
    if not WINDOWS:
        return None
    import ctypes
    from ctypes import wintypes as w

    class Basic(ctypes.Structure):
        _fields_ = [("t1", ctypes.c_int64), ("t2", ctypes.c_int64), ("flags", w.DWORD), ("min", ctypes.c_size_t), ("max", ctypes.c_size_t),
                    ("count", w.DWORD), ("affinity", ctypes.c_size_t), ("priority", w.DWORD), ("scheduling", w.DWORD)]

    class Extended(ctypes.Structure):
        _fields_ = [("basic", Basic), ("io", ctypes.c_uint64 * 6), ("m1", ctypes.c_size_t), ("m2", ctypes.c_size_t), ("m3", ctypes.c_size_t), ("m4", ctypes.c_size_t)]
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = w.HANDLE
    k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    job, info = k.CreateJobObjectW(None, None), Extended()
    info.basic.flags = 0x2000  # everything in it ends when the last handle to it closes
    if job and k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
        k.AssignProcessToJobObject(job, int(proc._handle))
    return job


def stay_awake():
    """Keep the computer from going to sleep. Returns what ends that; call it from the same thread. None: not possible here."""
    try:
        if MAC:
            p = subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
            return lambda: (p.terminate(), p.wait())
        if WINDOWS:
            import ctypes
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
            return lambda: ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
        if shutil.which("systemd-inhibit"):
            p = subprocess.Popen(["systemd-inhibit", "--what=idle:sleep", "--who=Open Model Chat", "--why=Downloading a model", "sh", "-c", f"while kill -0 {os.getpid()}; do sleep 5; done"],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return lambda: kill_tree(p)
    except OSError:
        pass
    return None
