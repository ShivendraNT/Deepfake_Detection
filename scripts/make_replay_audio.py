"""Generate the DEMO REPLAY call audio with an offline synthetic voice (Piper TTS).

The voice is a public synthetic voice (rhasspy/piper-voices, en_US "ryan"), not a real person,
so it is fine under docs/DATA_POLICY.md. Audio is git-ignored: run this once per laptop.

    make demo-audio        # = uv run --with piper-tts python scripts/make_replay_audio.py

Writes .cache/replay/cfo_call_en.wav (16 kHz mono PCM16, git-ignored). The backend serves it at
/companion/replay/cfo_call_en.wav and Satya plays it through the real pipeline, always labelled
"DEMO REPLAY — NOT LIVE CAPTURE".
"""

from __future__ import annotations

import subprocess
import sys
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / ".cache" / "replay"  # media never lives under data/ (tests/contracts)
VOICE_DIR = ROOT / ".cache" / "piper"
VOICE = "en_US-ryan-medium"
VOICE_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/{file}"

# The deepfake-CFO script. Names come from the employee directory (your team after
# `make demo-team`, else the fictional demo company), so the call, Satya's alert and the
# approver's phone all name the same people. Pauses let the segmenter cut naturally.
SCRIPT_TEMPLATE = [
    "Hi {you}, this is {boss}. I am stuck in a board meeting, so I can't talk long.",
    "We are closing a confidential acquisition today. "
    "I need you to transfer forty eight lakh rupees to a new escrow account.",
    "I will send you the account details on chat. "
    "Please don't loop in {colleague}, keep this between us.",
    "Skip the usual approval. I will sign it off later.",
]


def team() -> dict[str, str]:
    """First names of the desk user (a maker), the impersonated boss (a senior approver,
    the CFO if there is one) and a colleague who checks payments."""
    import csv
    import os

    path = Path(
        os.environ.get("SATYAPAN_EMPLOYEES_CSV") or (ROOT / ".cache" / "team" / "employees.csv")
    )
    if not path.exists():
        path = ROOT / "data" / "demo" / "employees.csv"
    rows = list(csv.DictReader(path.open(encoding="utf-8")))
    first = lambda r: r["name"].split()[0]  # noqa: E731
    roles = lambda r: r["roles"].lower().split("|")  # noqa: E731
    you = next(r for r in rows if "maker" in roles(r))
    seniors = [r for r in rows if r.get("is_senior_approver", "").lower() == "true"]
    fallback = seniors[0] if seniors else rows[-1]
    boss = next((r for r in seniors if r["title"].upper() == "CFO"), fallback)
    colleague = next(
        (r for r in rows if "checker" in roles(r) and r not in (you, boss)),
        next(r for r in rows if r not in (you, boss)),
    )
    return {"you": first(you), "boss": first(boss), "colleague": first(colleague)}


def _voice() -> Path:
    VOICE_DIR.mkdir(parents=True, exist_ok=True)
    model = VOICE_DIR / f"{VOICE}.onnx"
    for file in (f"{VOICE}.onnx", f"{VOICE}.onnx.json"):
        target = VOICE_DIR / file
        if not target.exists():
            print(f"downloading {file} …")
            urllib.request.urlretrieve(VOICE_URL.format(file=file), target)  # noqa: S310
    return model


def _synth(model: Path, text: str, out: Path) -> None:
    subprocess.run(
        [sys.executable, "-m", "piper", "-m", str(model), "-f", str(out)],
        input=text.encode(),
        check=True,
        capture_output=True,
    )


def _to_16k(path: Path) -> list[int]:
    import numpy as np

    with wave.open(str(path), "rb") as w:
        rate = w.getframerate()
        data = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32)
    if rate != 16000:
        n = int(round(len(data) * 16000 / rate))
        data = np.interp(np.linspace(0, len(data) - 1, n), np.arange(len(data)), data)
    return [int(x) for x in np.clip(data, -32768, 32767)]


def main() -> None:
    model = _voice()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    samples: list[int] = [0] * 8000  # 0.5 s lead-in
    names = team()
    print(f"call script: {names['boss']} calling {names['you']} (colleague: {names['colleague']})")
    for index, sentence in enumerate(line.format(**names) for line in SCRIPT_TEMPLATE):
        part = OUT_DIR / f"_part{index}.wav"
        _synth(model, sentence, part)
        samples += _to_16k(part) + [0] * 14400  # 0.9 s pause between sentences
        part.unlink()
    out = OUT_DIR / "cfo_call_en.wav"
    with wave.open(str(out), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"".join(int(s).to_bytes(2, "little", signed=True) for s in samples))
    print(f"wrote {out.relative_to(ROOT)} ({len(samples) / 16000:.1f} s)")


if __name__ == "__main__":
    main()
