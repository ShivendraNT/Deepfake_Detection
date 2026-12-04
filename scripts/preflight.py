"""Presenter preflight: is this laptop ready for the five-minute Satya + Forensic Lab demo?

    make preflight          # = uv run python scripts/preflight.py

Checks everything the stage flow in docs/PRESENTER.md touches, without starting the app:
engine imports, each model, the speech engine's speed on the demo call, the replay clip, the
investigation dataset, the desktop app's build, screen reading, the port, and the Wi-Fi address
a phone would use. Prints one line per item with the command that fixes it.
Exit 0 = ready (warnings allowed), 1 = something the demo needs is missing.
"""

from __future__ import annotations

import os
import shutil
import socket
import sys
import time
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

OK, WARN, FAIL = "ok", "warn", "fail"
MARK = {OK: "\033[32m✓\033[0m", WARN: "\033[33m!\033[0m", FAIL: "\033[31m✗\033[0m"}
if not sys.stdout.isatty() or os.environ.get("NO_COLOR"):
    MARK = {OK: "✓", WARN: "!", FAIL: "✗"}

results: list[tuple[str, str]] = []


def check(title: str, fix: str = "", *, optional: bool = False) -> Callable[..., object]:
    """Run the decorated function now; it returns a detail string or raises to fail."""

    def run(fn: Callable[[], str]) -> Callable[[], str]:
        t0 = time.perf_counter()
        try:
            detail = fn()
            status = OK
        except Exception as exc:  # noqa: BLE001 - every failure becomes one readable line
            detail = str(exc).splitlines()[0][:160] or type(exc).__name__
            status = WARN if optional else FAIL
        took = time.perf_counter() - t0
        line = f"  {MARK[status]} {title:<34} {detail}"
        if took > 2:
            line += f"  ({took:.0f} s)"
        if status != OK and fix:
            line += f"\n      → {fix}"
        print(line, flush=True)
        results.append((status, title))
        return fn

    return run


print("\nSatyapan preflight — demo readiness on this laptop\n")


@check("Engine (Python package)", "make sync  (or: make lab-setup)")
def _engine() -> str:
    from satyapan.api.app import create_app
    from satyapan.settings import Settings

    create_app(Settings())
    return "imports and builds"


state = None


@check("Speech engine (Whisper)", "make asr")
def _asr() -> str:
    global state
    from satyapan.api.state import AppState
    from satyapan.settings import Settings

    state = AppState.build(Settings())
    engine = state.transcriber()
    warm = getattr(engine, "warm_up", None)
    if callable(warm):
        warm()
    st = state.asr_status()
    if not st.get("ready"):
        raise RuntimeError(st.get("error") or "not ready")
    return f"{st.get('engine')} · {st.get('model')}"


@check(
    "Speech speed on the demo call",
    "make doctor  (details); a faster laptop or a smaller model",
    optional=True,
)
def _asr_speed() -> str:
    from satyapan.adapters.transcribe_local import decode_wav

    clip = ROOT / ".cache" / "replay" / "cfo_call_en.wav"
    if state is None or not clip.exists():
        raise RuntimeError("skipped (needs the speech engine and the replay clip)")
    samples = decode_wav(clip.read_bytes())
    seconds = samples.size / 16000
    t0 = time.perf_counter()
    state.transcriber().transcribe_samples(samples[: 16000 * 10], "en")
    took = time.perf_counter() - t0
    if took > 10:
        raise RuntimeError(f"{took:.1f} s for 10 s of speech: captions will lag")
    return f"{took:.1f} s per 10 s of speech (clip {seconds:.0f} s)"


@check("Voice-clone model", "make voice", optional=True)
def _voice() -> str:
    if state is None or state.voice_scorer() is None:
        raise RuntimeError(getattr(state, "_voice_error", None) or "not installed")
    return "installed"


@check("Face model (video + photos)", "make video", optional=True)
def _video() -> str:
    st = state.video_status() if state else {"ready": False, "error": "engine not built"}
    if not st.get("ready"):
        raise RuntimeError(st.get("error") or "not installed")
    return str(st.get("model"))


@check("Forensic Lab models", "make forensics-models", optional=True)
def _lab_models() -> str:
    from satyapan.forensics.registry import registry

    status = registry().status()
    missing = [k for k, v in status.items() if not v.get("available")]
    if missing:
        raise RuntimeError(f"missing: {', '.join(missing)}")
    return f"{len(status)} available"


@check("Demo call clip", "make demo-audio")
def _replay() -> str:
    folder = Path(os.environ.get("SATYAPAN_REPLAY_DIR") or ROOT / ".cache" / "replay")
    clips = sorted(p.name for p in folder.glob("*.wav"))
    if not clips:
        raise RuntimeError(f"no *.wav in {folder}")
    return ", ".join(clips[:3])


@check("Investigation dataset (Lab)", "make demo-dataset", optional=True)
def _dataset() -> str:
    import json

    from satyapan.forensics.demo import DEMO_DIR, demo_file

    items = json.loads((DEMO_DIR / "manifest.json").read_text())["items"]
    missing = [i["file"] for i in items if not demo_file(i["file"]).exists()]
    if missing:
        raise RuntimeError(f"{len(missing)} of {len(items)} exhibits not built")
    return f"{len(items)} exhibits"


@check("Desktop app", "cd desktop && npm ci   (make app does it)")
def _desktop() -> str:
    if not (ROOT / "desktop" / "node_modules" / "electron").exists():
        raise RuntimeError("dependencies not installed")
    return "dependencies installed"


@check("Screen reading (Scan my screen)", "sudo apt install tesseract-ocr", optional=True)
def _ocr() -> str:
    if sys.platform == "darwin":
        return "macOS Vision (built in)"
    if sys.platform == "win32":
        return "Windows OCR (built in)"
    if not shutil.which("tesseract"):
        raise RuntimeError("tesseract not installed")
    return "tesseract"


@check(
    "Port 8000", "stop the other program, or let Satya pick a free port (automatic)", optional=True
)
def _port() -> str:
    with socket.socket() as s:
        s.settimeout(0.5)
        if s.connect_ex(("127.0.0.1", 8000)) != 0:
            return "free (Satya will start the engine here)"
    import urllib.request

    try:
        body = urllib.request.urlopen("http://127.0.0.1:8000/companion/health", timeout=2).read()
        if b"satyapan.policy" in body:
            return "a Satyapan engine is already running (Satya will use it)"
    except Exception:  # noqa: BLE001
        pass
    raise RuntimeError("taken by another program")


@check("Wi-Fi address for phone approvals", "join Wi-Fi or a phone hotspot", optional=True)
def _lan() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))  # no packet is sent; picks the outward interface
            ip = s.getsockname()[0]
        except OSError:
            ip = "127.0.0.1"
    if ip.startswith("127."):
        raise RuntimeError("no network address")
    return f"{ip} (Presenter ▸ Let an approver's phone on this Wi-Fi confirm)"


fails = [t for s, t in results if s == FAIL]
warns = [t for s, t in results if s == WARN]
print()
if fails:
    print(f"Not ready: {', '.join(fails)}.")
elif warns:
    print(f"Ready for the demo. Optional parts missing: {', '.join(warns)}.")
else:
    print("Ready for the demo. Start it with: make app")
sys.exit(1 if fails else 0)
