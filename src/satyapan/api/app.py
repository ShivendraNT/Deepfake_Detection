"""FastAPI app factory. PRE-IMPLEMENTED (T01). Run: `make run`, then open http://127.0.0.1:8000/docs."""

from __future__ import annotations

import os
import re
import threading
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from satyapan.api import (
    routes_cases,
    routes_citizen,
    routes_companion,
    routes_lab,
    routes_live,
    routes_reports,
    routes_seal,
    routes_verify,
)
from satyapan.api.state import AppState
from satyapan.settings import Settings, get_settings

_TASK_RE = re.compile(r"(T\d{2})")


def _warm_speech_engine(state: AppState) -> None:
    """`make run` and the desktop app set SATYAPAN_WARMUP=1 (or the older SATYAPAN_ASR_WARMUP=1):
    load Whisper, the voice, face and video models now, in the background, so the first call,
    voice note or photo is not the slow one. Off by default (tests never load a model)."""
    if "1" not in (os.environ.get("SATYAPAN_WARMUP"), os.environ.get("SATYAPAN_ASR_WARMUP")):
        return

    def run() -> None:
        for name in ("transcriber", "voice_scorer", "image_checker", "video", "text_model"):
            try:
                model = getattr(state, name)()
                warm = getattr(model, "warm_up", None)
                if callable(warm):
                    warm()
            except Exception:  # noqa: BLE001 - each error is reported by /companion/health
                continue

    threading.Thread(target=run, name="model-warmup", daemon=True).start()


def _exit_with_parent() -> None:
    """Started by the desktop app (SATYAPAN_PARENT_PID): exit when that app is gone, even after
    a hard kill, so no orphan engine keeps the port. POSIX only; Windows ends the child itself."""
    raw = os.environ.get("SATYAPAN_PARENT_PID", "")
    if not raw.isdigit() or os.name != "posix":
        return
    parent = int(raw)

    def watch() -> None:
        while True:
            time.sleep(2.0)
            try:
                os.kill(parent, 0)
            except ProcessLookupError:
                os._exit(0)
            except PermissionError:
                continue  # exists, owned by someone else

    threading.Thread(target=watch, name="parent-watch", daemon=True).start()


_LAB_DEV_ORIGINS = {
    f"http://{h}:{p}" for h in ("127.0.0.1", "localhost") for p in (5173, 5174, 5175)
}


def _lab_host_allowed(request: Request) -> bool:
    """DNS-rebinding guard: the lab answers only to the names of this workstation (plus any
    listed in SATYAPAN_LAB_HOSTS for a LAN deployment)."""
    host = request.headers.get("host", "").rsplit(":", 1)[0].strip("[]").lower()
    extra = {
        h.strip().lower() for h in os.environ.get("SATYAPAN_LAB_HOSTS", "").split(",") if h.strip()
    }
    return host in {"127.0.0.1", "localhost", "::1", "testserver"} | extra


def _lab_origin_allowed(origin: str, request: Request) -> bool:
    own = f"{request.url.scheme}://{request.headers.get('host', '')}"
    extra = {o.strip() for o in os.environ.get("SATYAPAN_LAB_ORIGINS", "").split(",") if o.strip()}
    return origin == own or origin in _LAB_DEV_ORIGINS or origin in extra


def create_app(settings: Settings | None = None, state: AppState | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        _warm_speech_engine(app.state.satyapan)
        _exit_with_parent()
        yield

    app = FastAPI(
        title="Satyapan — Multimedia Forensic Lab",
        description="Multimedia evidence authentication, deepfake detection and provenance "
        "analysis for investigators. Dashboard: /lab",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.state.satyapan = state or AppState.build(settings)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def lab_same_origin_only(request: Request, call_next):  # type: ignore[no-untyped-def]
        """Evidence must not be readable by other websites open in the examiner's browser: the
        lab API answers only its own dashboard (same origin) or local dev servers, whatever
        the global CORS setting of the older consumer routes."""
        if request.url.path.startswith(("/lab/api", "/api/lab/api")):
            if not _lab_host_allowed(request):
                return JSONResponse(status_code=403, content={"detail": "unknown host"})
            origin = request.headers.get("origin")
            if origin and not _lab_origin_allowed(origin, request):
                return JSONResponse(
                    status_code=403, content={"detail": "cross-origin access to the lab is refused"}
                )
        return await call_next(request)

    @app.exception_handler(NotImplementedError)
    async def not_implemented(_: Request, exc: NotImplementedError) -> JSONResponse:
        msg = str(exc)
        m = _TASK_RE.search(msg)
        return JSONResponse(
            status_code=501,
            content={
                "detail": "not implemented yet",
                "task": m.group(1) if m else None,
                "hint": msg,
            },
        )

    for r in (
        routes_lab,
        routes_cases,
        routes_verify,
        routes_reports,
        routes_live,
        routes_citizen,
        routes_seal,
        routes_companion,
    ):
        app.include_router(r.router)
        app.include_router(r.router, prefix="/api")
    return app


def __getattr__(name: str) -> FastAPI:
    # `uvicorn satyapan.api.app:app` builds the app lazily (imports stay side-effect free).
    if name == "app":
        return create_app()
    raise AttributeError(name)
