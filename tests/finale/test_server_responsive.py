"""The server stays responsive while a slow detector runs (a frozen event loop froze Satya)."""

from __future__ import annotations

import importlib
import threading
import time
from typing import Any

companion_router = importlib.import_module("satyapan.api.companion.router")


def test_health_answers_while_a_file_is_being_analysed(client, monkeypatch) -> None:
    started = threading.Event()

    real = companion_router._service

    class SlowService:
        def __init__(self, inner: Any) -> None:
            self._inner = inner

        def __getattr__(self, name: str) -> Any:
            return getattr(self._inner, name)

        def submit_file(self, *args: Any, **kwargs: Any) -> Any:
            started.set()
            time.sleep(2.0)  # a voice / video check takes seconds
            raise companion_router.CompanionNotFound("no such case")

    monkeypatch.setattr(companion_router, "_service", lambda state: SlowService(real(state)))
    upload = threading.Thread(
        target=lambda: client.post(
            "/companion/files", files={"file": ("call.wav", b"RIFF0000", "audio/wav")}
        )
    )
    upload.start()
    assert started.wait(5)
    t0 = time.perf_counter()
    assert client.get("/companion/health").status_code == 200
    assert time.perf_counter() - t0 < 1.5, "health waited for the detector: event loop blocked"
    upload.join(10)
