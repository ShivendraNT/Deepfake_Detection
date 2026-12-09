"""Phone alerts for OOB-Confirm (`make demo-phone`): the approver's phone buzzes, nothing else
leaves the laptop, the number comes from the directory, and a failing alert changes nothing."""

from __future__ import annotations

import base64
import importlib.util
import json
import sys
import urllib.parse
from pathlib import Path

import pytest

from satyapan.adapters.base import InAppMailer
from satyapan.adapters.phone_alert import AlertConfig, AlertingMailer, PhoneAlerts, e164
from satyapan.contracts.master import Employee

ROOT = Path(__file__).resolve().parents[2]

BOSS = Employee(
    employee_id="emp_rajesh", name="Anjali Rao", email="anjali.rao@demo-industries.example",
    title="CFO", roles=["requester", "checker"], phone_on_file="+91-99999-12345",
    is_senior_approver=True,
)  # fmt: skip


class Recorder:
    def __init__(self, status: int = 200, fail: bool = False) -> None:
        self.calls: list[tuple[str, bytes, dict[str, str]]] = []
        self.status, self.fail = status, fail

    def __call__(self, url: str, data: bytes, headers: dict[str, str]) -> int:
        self.calls.append((url, data, headers))
        if self.fail:
            raise TimeoutError("network down")
        return self.status


def config(**kw: str) -> AlertConfig:
    base = {"ntfy_topic": "satya-test", "page_url": "http://192.168.1.20:8000"}
    return AlertConfig(**{**base, **kw})


def test_numbers_are_normalised_and_demo_numbers_are_never_texted() -> None:
    assert e164("9999912345") == "+919999912345"
    assert e164("09999912345") == "+919999912345"
    assert e164("+91-99999-12345") == "+919999912345"
    assert e164("+91-00000-20003") is None  # the fictional directory
    assert e164("") is None


def test_push_carries_no_case_details_and_opens_the_page_for_that_person() -> None:
    post = Recorder()
    sent = PhoneAlerts(config(), post=post).notify(BOSS)
    assert sent == ["ntfy"]
    url, data, headers = post.calls[0]
    assert url == "https://ntfy.sh/satya-test"
    text = data.decode()
    assert "Anjali" in text and "/oob?user=emp_rajesh" in text
    assert not any(ch in text for ch in "₹•") and "FAK" not in text and "A/c" not in text
    assert headers["Click"] == "http://192.168.1.20:8000/oob?user=emp_rajesh"


def test_sms_goes_to_the_directory_number_through_twilio() -> None:
    post = Recorder(status=201)
    cfg = config(ntfy_topic="", twilio_sid="ACtest", twilio_token="tok", twilio_from="+15550001")
    assert PhoneAlerts(cfg, post=post).notify(BOSS) == ["sms"]
    url, data, headers = post.calls[0]
    assert url == "https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages.json"
    form = urllib.parse.parse_qs(data.decode())
    assert form["To"] == ["+919999912345"] and form["From"] == ["+15550001"]
    assert headers["Authorization"] == "Basic " + base64.b64encode(b"ACtest:tok").decode()


def test_a_failing_alert_never_breaks_the_oob_message() -> None:
    inner = InAppMailer()
    alerts = PhoneAlerts(config(), post=Recorder(fail=True))
    mailer = AlertingMailer(inner, lambda: {BOSS.employee_id: BOSS}, alerts, background=False)
    assert mailer.send(BOSS.email, "Confirm", "/oob/tok123") == "inapp-1"
    assert inner.outbox[-1]["to"] == BOSS.email
    assert mailer.alerts.sent == [{"employee_id": "emp_rajesh", "channels": ""}]


def test_only_the_person_the_message_is_for_is_alerted() -> None:
    post = Recorder()
    mailer = AlertingMailer(InAppMailer(), lambda: {BOSS.employee_id: BOSS},
                            PhoneAlerts(config(), post=post), background=False)  # fmt: skip
    mailer.send("someone.else@demo-industries.example", "Confirm", "/oob/x")
    assert post.calls == []


def test_tests_and_plain_engines_never_alert(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("SATYAPAN_ALERTS_FILE", "SATYAPAN_NTFY_TOPIC", "SATYAPAN_TWILIO_SID"):
        monkeypatch.delenv(name, raising=False)
    assert not AlertConfig.load().enabled
    from satyapan.api.state import AppState
    from satyapan.settings import Settings

    assert isinstance(AppState.build(Settings()).mailer(), InAppMailer)


def test_the_engine_alerts_when_the_file_is_handed_over(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    alerts = tmp_path / "alerts.json"
    alerts.write_text(json.dumps({"ntfy_topic": "satya-abc"}), encoding="utf-8")
    monkeypatch.setenv("SATYAPAN_ALERTS_FILE", str(alerts))
    from satyapan.api.state import AppState
    from satyapan.settings import Settings

    state = AppState.build(Settings())
    mailer = state.mailer()
    assert isinstance(mailer, AlertingMailer)
    assert mailer.inner is state.in_app_mailer
    assert mailer.alerts.config.ntfy_topic == "satya-abc"


def _script():  # type: ignore[no-untyped-def]
    sys.path.insert(0, str(ROOT / "scripts"))
    spec = importlib.util.spec_from_file_location(
        "set_demo_phone", ROOT / "scripts" / "set_demo_phone.py"
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_demo_phone_sets_the_cfo_number_in_the_local_directory(tmp_path: Path) -> None:
    mod = _script()
    out = tmp_path / "employees.csv"
    boss = mod.set_boss_phone("9999912345", out)
    assert boss["title"] == "CFO" and boss["phone_on_file"] == "+91-99999-12345"
    rows = mod.read_rows(out)
    assert sum(r["phone_on_file"] == "+91-99999-12345" for r in rows) == 1
    with pytest.raises(SystemExit):
        mod.set_boss_phone("12345", out)
