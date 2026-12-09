"""Tell the approver's phone that Satya is waiting for their answer (OOB-Confirm nudge).

The answer itself still happens on the approval page served by this laptop. This only makes
the phone buzz, so nobody has to scan a code mid-call. Two optional channels:

* ntfy push (free, no account): the approver installs the ntfy app and subscribes to a topic.
* SMS through Twilio (needs the presenter's own Twilio account).

Configuration is local only: `.cache/team/alerts.json` written by `make demo-phone`
(git-ignored, handed to the engine as SATYAPAN_ALERTS_FILE), or the environment
(SATYAPAN_NTFY_TOPIC, SATYAPAN_TWILIO_SID / _TOKEN / _FROM, SATYAPAN_PHONE_URL).
The phone number is the approver's `phone_on_file` in the employee directory, never a number
from a call or message (AGENTS.md rule 5).

Data hygiene: the message says only that a payment is waiting for the person's answer and
links to the local page. No amount, account, payee or name leaves the laptop.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import socket
import threading
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from satyapan.adapters.base import Mailer
from satyapan.contracts.master import Employee
from satyapan.settings import REPO_ROOT

log = logging.getLogger("satyapan.alerts")

ALERTS_FILE = REPO_ROOT / ".cache" / "team" / "alerts.json"
FAKE_PHONE = re.compile(r"^\+?91-?0{5}")  # the demo directory's +91-00000-… numbers
TIMEOUT_S = 6.0

Post = Callable[[str, bytes, dict[str, str]], int]


def _post(url: str, data: bytes, headers: dict[str, str]) -> int:
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as res:  # noqa: S310 - fixed https hosts
        return int(res.status)


def e164(phone: str) -> str | None:
    """'+91-79825-51064' / '07982551064' / '7982551064' -> '+917982551064'. Fake numbers -> None."""
    if not phone or FAKE_PHONE.match(phone.strip()):
        return None
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10:
        digits = "91" + digits
    return "+" + digits if 11 <= len(digits) <= 15 else None


def lan_url(port: int = 8000) -> str:
    """This laptop's Wi-Fi address (no packet is sent: UDP connect only picks a route)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = str(s.getsockname()[0])
    except OSError:
        ip = "127.0.0.1"
    return f"http://{ip}:{port}"


@dataclass(frozen=True)
class AlertConfig:
    ntfy_topic: str = ""
    ntfy_server: str = "https://ntfy.sh"
    twilio_sid: str = ""
    twilio_token: str = ""
    twilio_from: str = ""
    page_url: str = ""

    @property
    def enabled(self) -> bool:
        return bool(self.ntfy_topic or self.sms_enabled)

    @property
    def sms_enabled(self) -> bool:
        return bool(self.twilio_sid and self.twilio_token and self.twilio_from)

    @classmethod
    def load(cls, path: Path | None = None) -> AlertConfig:
        # Only an explicit file: `make run|live|lab` and the desktop app pass ALERTS_FILE when it
        # exists; tests never do, so `make check` can never message a real phone.
        env_path = os.environ.get("SATYAPAN_ALERTS_FILE")
        path = path or (Path(env_path) if env_path else None)
        data: dict[str, Any] = {}
        if path is not None and path.is_file():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                log.warning("ignoring unreadable %s", path)
        twilio = data.get("twilio") or {}

        def pick(env: str, value: Any) -> str:
            return str(os.environ.get(env) or value or "").strip()

        return cls(
            ntfy_topic=pick("SATYAPAN_NTFY_TOPIC", data.get("ntfy_topic")),
            ntfy_server=pick("SATYAPAN_NTFY_SERVER", data.get("ntfy_server")) or "https://ntfy.sh",
            twilio_sid=pick("SATYAPAN_TWILIO_SID", twilio.get("sid")),
            twilio_token=pick("SATYAPAN_TWILIO_TOKEN", twilio.get("token")),
            twilio_from=pick("SATYAPAN_TWILIO_FROM", twilio.get("from")),
            page_url=pick("SATYAPAN_PHONE_URL", data.get("page_url")),
        )


@dataclass
class PhoneAlerts:
    config: AlertConfig
    post: Post = _post
    sent: list[dict[str, str]] = field(default_factory=list)

    def link(self, employee: Employee) -> str:
        base = (self.config.page_url or lan_url()).rstrip("/")
        return f"{base}/oob?user={urllib.parse.quote(employee.employee_id)}"

    def message(self, employee: Employee) -> str:
        first = employee.name.split()[0] if employee.name else "there"
        return (
            f"Satya: {first}, a payment is being made at the finance desk on your behalf. "
            f"Did you ask for it? Answer here: {self.link(employee)}"
        )

    def notify(self, employee: Employee) -> list[str]:
        """Best effort, every channel independently. Returns the channels that accepted it."""
        ok: list[str] = []
        text = self.message(employee)
        if self.config.ntfy_topic:
            try:
                url = f"{self.config.ntfy_server.rstrip('/')}/{self.config.ntfy_topic}"
                status = self.post(
                    url,
                    text.encode("utf-8"),
                    {
                        "Title": "Satya needs your answer",
                        "Priority": "urgent",
                        "Tags": "rotating_light",
                        "Click": self.link(employee),
                    },
                )
                if 200 <= status < 300:
                    ok.append("ntfy")
            except Exception as e:  # noqa: BLE001 - a nudge must never break OOB-Confirm
                log.warning("ntfy alert failed: %s", type(e).__name__)
        to = e164(employee.phone_on_file)
        if self.config.sms_enabled and to:
            try:
                sid = self.config.twilio_sid
                auth = base64.b64encode(f"{sid}:{self.config.twilio_token}".encode()).decode()
                body = urllib.parse.urlencode(
                    {"To": to, "From": self.config.twilio_from, "Body": text}
                ).encode()
                status = self.post(
                    f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                    body,
                    {
                        "Authorization": f"Basic {auth}",
                        "Content-Type": "application/x-www-form-urlencoded",
                    },
                )
                if 200 <= status < 300:
                    ok.append("sms")
            except Exception as e:  # noqa: BLE001
                log.warning("SMS alert failed: %s", type(e).__name__)
        self.sent.append({"employee_id": employee.employee_id, "channels": ",".join(ok)})
        return ok


@dataclass
class AlertingMailer:
    """Delivers OOB messages through `inner` (unchanged), then nudges the recipient's phone in
    the background. A failing or slow nudge never delays or loses the OOB request."""

    inner: Mailer
    directory: Callable[[], dict[str, Employee]]
    alerts: PhoneAlerts
    background: bool = True

    def send(self, to: str, subject: str, body: str) -> str:
        msg_id = self.inner.send(to, subject, body)
        employee = next(
            (e for e in self.directory().values() if e.email.lower() == to.lower()), None
        )
        if employee is not None:
            if self.background:
                threading.Thread(target=self.alerts.notify, args=(employee,), daemon=True).start()
            else:
                self.alerts.notify(employee)
        return msg_id
