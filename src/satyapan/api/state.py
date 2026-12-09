"""Application state shared by all routes. PRE-IMPLEMENTED (T01)."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import Any

from satyapan.adapters.base import InAppMailer, Mailer, Transcriber
from satyapan.master.store import MasterData, load_master
from satyapan.repository import CaseRepository
from satyapan.settings import Settings
from satyapan.vault.custody import CustodyLog
from satyapan.voice.rules import VoiceThresholds, load_thresholds


@dataclass
class AppState:
    settings: Settings
    master: MasterData
    repo: CaseRepository
    custody: CustodyLog
    thresholds: VoiceThresholds
    in_app_mailer: InAppMailer = field(default_factory=InAppMailer)
    # Created lazily by the task that owns them (so a missing task -> HTTP 501, not a crash):
    _oob: Any = None  # T12: OOBService
    _live: Any = None  # T11: LiveService
    _watchlist: Any = None  # T13: Watchlist
    _store: Any = None  # T09: BlobStore
    _seal: Any = None  # C14 Satyapan Seal: SealServices (needs the `seal` extra)
    _companion: Any = None  # T25: CompanionService
    _load_locks: dict[str, Any] = field(default_factory=dict, repr=False, compare=False)
    _transcriber: Any = None  # finale: the shared local speech engine (see transcriber())
    transcriber_override: Transcriber | None = None  # tests inject FakeTranscriber here
    _video: Any = None  # finale: VideoAnalyzer, or False when unavailable on this machine
    _video_error: str | None = None
    video_override: Any = None  # tests inject a fake analyzer here
    _text_model: Any = None  # scam-text model, or False when config/text_model.* are missing
    _voice_scorer: Any = None  # voice-clone model, or False when its files are missing
    _voice_error: str | None = None
    voice_scorer_override: Any = None  # tests inject a fake WindowScorer here
    _image: Any = None  # ImageFaceChecker, or False when the face model is unavailable
    _image_error: str | None = None
    image_override: Any = None  # tests inject a fake checker here

    @classmethod
    def build(cls, settings: Settings) -> AppState:
        master = load_master(settings.data_dir)
        return cls(
            settings=settings,
            master=master,
            repo=(
                CaseRepository.from_fixtures(master, settings.data_dir / "cases")
                if settings.sample_cases
                else CaseRepository(master=master)
            ),
            custody=CustodyLog(settings.custody_db),
            thresholds=load_thresholds(settings.voice_thresholds_path),
        )

    def mailer(self) -> Mailer:
        """SES in AWS mode (T12), else the in-app mailer. Falls back on any SES error."""
        if self.settings.aws_mode and self.settings.ses_sender:
            try:
                from satyapan.adapters.ses_mailer import SesMailer

                return SesMailer(self.settings)
            except Exception:  # noqa: BLE001 - fallback by design
                return self.in_app_mailer
        from satyapan.adapters.phone_alert import AlertConfig, AlertingMailer, PhoneAlerts

        alerts = AlertConfig.load()
        if alerts.enabled:  # `make demo-phone`: also buzz the approver's phone
            return AlertingMailer(
                self.in_app_mailer, lambda: self.master.employees, PhoneAlerts(alerts)
            )
        return self.in_app_mailer

    def oob(self) -> Any:
        if self._oob is None:
            from satyapan.workflows.oob import OOBService

            self._oob = OOBService(mailer=self.mailer())
        return self._oob

    def store(self) -> Any:
        if self._store is None:
            from satyapan.vault.storage import get_storage

            self._store = get_storage(self.settings)
        return self._store

    def watchlist(self) -> Any:
        if self._watchlist is None:
            from satyapan.workflows.watchlist import Watchlist

            self._watchlist = Watchlist()
        return self._watchlist

    def seal(self) -> Any:
        if self._seal is None:
            from satyapan.seal.service import SealServices

            self._seal = SealServices.build()
        return self._seal

    def _loading(self, name: str) -> Any:
        """A lock per model: loading Whisper never makes a health check wait for it."""
        return self._load_locks.setdefault(name, threading.Lock())

    def preload(self, name: str) -> None:
        """Load one model in a background thread unless it is loaded or already loading."""
        lock = self._loading(name if name != "image_checker" else "image")
        if lock.locked():
            return

        def run() -> None:
            try:
                getattr(self, name)()
            except Exception:  # noqa: BLE001 - the status accessors report the error
                return

        threading.Thread(target=run, name=f"preload-{name}", daemon=True).start()

    def transcriber(self) -> Any:
        """The one speech engine for live calls and voice notes.

        Tests inject `transcriber_override`. Otherwise a local Whisper engine (mlx-whisper on
        Apple Silicon, faster-whisper elsewhere), or an UnavailableTranscriber that explains
        what to install. Never a silent fake: a deaf Satya must say so.
        """
        if self.transcriber_override is not None:
            return self.transcriber_override
        with self._loading("transcriber"):  # one load even when warm-up and a request race
            if self._transcriber is None:
                from satyapan.adapters.transcribe_local import build_transcriber

                self._transcriber = build_transcriber()
                self._prime_names(self._transcriber)
        return self._transcriber

    def _prime_names(self, engine: Any) -> None:
        """Whisper spells unfamiliar Indian names wrongly ('Enjali' for Anjali): add the employee
        directory's names to its prompt, so captions and the claimed-caller match use the real
        spelling. Names only, from the trusted directory; never text from a call."""
        if not isinstance(getattr(engine, "prompt", None), str):
            return
        names = sorted({e.name for e in self.master.employees.values() if e.active})
        if names:
            engine.prompt = f"{engine.prompt} People: {', '.join(names)}."[:800]

    def asr_status(self) -> dict[str, Any]:
        """Readiness of the speech engine, for /companion/health and the Notebook."""
        engine = self.transcriber()
        status = getattr(engine, "status", None)
        if status is None:
            return {"engine": "override", "model": "", "ready": True, "error": None}
        result: dict[str, Any] = status.as_dict()
        return result

    def video(self) -> Any:
        """The video deepfake check (docs/VIDEO_DEEPFAKE.md), or None when this laptop lacks
        the `video` extra or the model files. Never a silent fake: video_status() says why."""
        if self.video_override is not None:
            return self.video_override
        with self._loading("video"):
            if self._video is None:
                try:
                    from satyapan.video.analyzer import VideoAnalyzer

                    self._video = VideoAnalyzer.load()
                except Exception as exc:  # noqa: BLE001 - VideoUnavailable or a broken install
                    self._video = False
                    self._video_error = str(exc)[:300]
        return self._video or None

    def voice_scorer(self) -> Any:
        """The voice-clone model (docs/VOICE_DEEPFAKE.md), or None when its two ONNX files are
        not on this laptop: voice notes are then transcribed and their asks checked, and the
        voice itself is reported as not analysed (never a silent pass)."""
        if self.voice_scorer_override is not None:
            return self.voice_scorer_override
        with self._loading("voice_scorer"):
            if self._voice_scorer is None:
                try:
                    from satyapan.voice.detector import load_default_detector

                    self._voice_scorer = load_default_detector(self.thresholds.model_version)
                except Exception as exc:  # noqa: BLE001 - missing files or onnxruntime
                    self._voice_scorer = False
                    self._voice_error = str(exc)[:300]
        return self._voice_scorer or None

    def image_checker(self) -> Any:
        """Face check for photos (same face CNN as the video check, one crop), or None."""
        if self.image_override is not None:
            return self.image_override
        with self._loading("image"):
            if self._image is None:
                try:
                    from satyapan.imagecheck.face import ImageFaceChecker

                    self._image = ImageFaceChecker.load()
                except Exception as exc:  # noqa: BLE001 - VideoUnavailable or a broken install
                    self._image = False
                    self._image_error = str(exc)[:300]
        return self._image or None

    def voice_status(self) -> dict[str, Any]:
        scorer = self.voice_scorer()
        return {
            "ready": scorer is not None,
            "error": None if scorer is not None else self._voice_error,
            "model": self.thresholds.model_version,
            "calibrated": bool(getattr(self.thresholds, "calibrated", False)),
        }

    def text_model(self) -> Any:
        """The shipped scam-text model (config/text_model.npz), or None if not present."""
        if self._text_model is None:
            try:
                from satyapan.textrisk.model import TextRiskModel

                self._text_model = TextRiskModel.load()
            except (FileNotFoundError, KeyError, ValueError):
                self._text_model = False
        return self._text_model or None

    def video_status(self, *, load: bool = True) -> dict[str, Any]:
        """load=False never blocks: an unloaded model is reported as loading and its load
        starts in the background (the health check must answer in milliseconds)."""
        if not load and self.video_override is None and self._video is None:
            self.preload("video")
            return {"ready": False, "loading": True, "error": None, "model": None}
        analyzer = self.video()
        if analyzer is None:
            return {"ready": False, "error": self._video_error, "model": None}
        thr = getattr(analyzer, "thresholds", None)
        return {
            "ready": True,
            "error": None,
            "model": getattr(thr, "model_version", "fake"),
            "calibrated": bool(getattr(thr, "calibrated", False)),
        }

    def live(self) -> Any:
        if self._live is None:
            from satyapan.live.service import LiveService

            self._live = LiveService(
                master=self.master,
                transcriber=self.transcriber(),
                thresholds=self.thresholds,
                video_factory=self.video,
                text_factory=self.text_model,
                voice_factory=self.voice_scorer,
            )
        return self._live

    def companion(self) -> Any:
        """T25: the desktop companion service (in-memory consent state + SSE bus)."""
        if self._companion is None:
            from satyapan.api.companion.service import CompanionService

            self._companion = CompanionService(master=self.master, repo=self.repo)
        return self._companion
