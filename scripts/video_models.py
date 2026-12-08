"""Fetch and verify the video-check model files (any OS: Windows, macOS, Linux).

    uv run python scripts/video_models.py            # download what has a URL, verify all
    uv run python scripts/video_models.py --verify   # only verify what is on disk

Files and their sha256 are listed in config/video_models.json. The product config
(`config/video_fusion.json`) uses GenD (the face CNN the benchmark selected, MIT), 1.2 GB,
built locally with `python -m research.video.export_gend` (or downloaded from
`SATYAPAN_GEND_MODEL_URL`). If GenD is absent, Satya uses the blend CNN with its own fallback
config (`config/video_fusion__blend.json`); that CNN is trained on FaceForensics++ and is not
hosted in this repo (the leader shares it, or rebuild it with
`python -m research.video.train_sbi`; `SATYAPAN_BLEND_MODEL_URL` downloads a team release).
Either CNN is enough; the script says which one is ready. A file with the wrong hash is deleted
and reported, never used.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.request
from contextlib import suppress
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "config" / "video_models.json"


def model_dir() -> Path:
    env = os.environ.get("SATYAPAN_VIDEO_MODELS")
    return Path(env) if env else ROOT / "models" / "video"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url, timeout=120) as resp, tmp.open("wb") as fh:  # noqa: S310
        while chunk := resp.read(1 << 20):
            fh.write(chunk)
    tmp.replace(dest)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify", action="store_true", help="do not download, only check")
    args = ap.parse_args()
    files = json.loads(MANIFEST.read_text(encoding="utf-8"))["files"]
    for meta in files.values():
        if meta.get("url_env") and os.environ.get(meta["url_env"]):
            meta["url"] = os.environ[meta["url_env"]]

    fusion = ROOT / "config" / "video_fusion.json"
    fallback = ROOT / "config" / "video_fusion__blend.json"
    selected = "gend_clip_l14.onnx"
    with suppress(FileNotFoundError, KeyError, ValueError):
        selected = str(json.loads(fusion.read_text(encoding="utf-8"))["cnn"]["file"])

    def locally_verified(dest: Path, got: str) -> bool:
        """A model exported on this machine is not byte-identical to the published one (ONNX
        export bytes change with the PyTorch version); the export's own numerical check against
        PyTorch is the guarantee, recorded with the file's hash in `<file>.verified.json`."""
        sidecar = dest.with_name(dest.name + ".verified.json")
        with suppress(FileNotFoundError, ValueError, KeyError):
            return json.loads(sidecar.read_text(encoding="utf-8"))["sha256"] == got
        return False

    def present(name: str) -> bool:
        meta = files.get(name, {})
        dest = model_dir() / name
        if not dest.exists():
            return False
        want = meta.get("sha256", "")
        got = sha256(dest)
        return not want or got == want or locally_verified(dest, got)

    for name, meta in files.items():
        dest = (model_dir().parent / meta["dir"] / name) if meta.get("dir") else model_dir() / name
        if not dest.exists() and meta.get("url") and not args.verify:
            print(f"downloading {name} ...")
            download(meta["url"], dest)
        if not dest.exists():
            how = meta.get("build") or "set its URL in config/video_models.json"
            if meta.get("optional"):
                print(f"OPTIONAL {name} not present ({meta['optional']}): {how}")
                continue
            if name == "blend_b0.onnx" and selected != name and present(selected):
                print(
                    f"OPTIONAL {name} not present (GenD is the selected CNN; blend is a fallback)"
                )
                continue
            print(f"MISSING  {name}: {how}")
            continue
        want = meta.get("sha256", "")
        got = sha256(dest)
        if want and got != want and locally_verified(dest, got):
            print(f"ok       {name}  built and verified on this machine (sha256 {got[:12]}...)")
            continue
        if want and got != want:
            dest.unlink()
            print(f"BAD HASH {name}: expected {want[:12]}..., got {got[:12]}... (deleted)")
            continue
        print(f"ok       {name}  sha256 {got[:12]}...  ({meta.get('license', '')[:60]})")

    face_ok = all(
        present(name) for name in ("face_detection_yunet_2023mar.onnx", "face_landmarker.task")
    )
    selected_ok = present(selected)
    blend_ok = present("blend_b0.onnx") and fallback.exists()
    ready = face_ok and (selected_ok or blend_ok)
    if ready:
        which = selected if selected_ok else "blend_b0.onnx (fallback)"
        print(f"video check ready ({which})")
        return 0
    print("video check NOT ready (Satya still runs; face check off)")
    return 1


if __name__ == "__main__":
    sys.exit(main())
