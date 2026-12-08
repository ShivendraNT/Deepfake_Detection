"""`make demo-team`: your own names in the demo, without touching ids, roles or policy."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import set_demo_team as team  # noqa: E402


def test_names_change_and_everything_else_stays(tmp_path: Path) -> None:
    rows = team.build("Shivendra Tripathi", "Anjali Rao", "Kabir Shah")
    you, boss, colleague = team.pick(rows)
    assert (you["name"], boss["name"], colleague["name"]) == (
        "Shivendra Tripathi", "Anjali Rao", "Kabir Shah",
    )  # fmt: skip
    assert you["employee_id"] == "emp_priya" and "maker" in team.roles(you)
    assert boss["is_senior_approver"] == "true" and boss["title"] == "CFO"
    assert boss["email"].endswith(".example") and boss["phone_on_file"].startswith("+91-00000")
    out = tmp_path / "employees.csv"
    team.write(rows, out)
    assert "Anjali Rao" in out.read_text(encoding="utf-8")


def test_duplicate_names_are_refused() -> None:
    with pytest.raises(SystemExit):
        team.build("Asha Rao", "Asha Rao", None)


def test_the_engine_and_the_call_script_use_the_team(tmp_path, monkeypatch) -> None:
    out = tmp_path / "employees.csv"
    team.write(team.build("Shivendra Tripathi", "Anjali Rao", None), out)
    monkeypatch.setenv("SATYAPAN_EMPLOYEES_CSV", str(out))
    from satyapan.master.store import load_master

    names = {e.name for e in load_master(ROOT / "data" / "demo").employees.values()}
    assert {"Shivendra Tripathi", "Anjali Rao"} <= names and "Rajesh Iyer" not in names
    import make_replay_audio

    script = make_replay_audio.team()
    assert script["you"] == "Shivendra" and script["boss"] == "Anjali"


def test_a_message_from_the_new_boss_names_the_new_boss(tmp_path, monkeypatch) -> None:
    out = tmp_path / "employees.csv"
    team.write(team.build("Shivendra Tripathi", "Anjali Rao", None), out)
    monkeypatch.setenv("SATYAPAN_EMPLOYEES_CSV", str(out))
    from fastapi.testclient import TestClient

    from satyapan.api.app import create_app
    from satyapan.settings import Settings

    client = TestClient(create_app(Settings()))
    start = {"version": "1", "consent": True, "source": "user_selected_email"}
    client.post("/companion/session/start", json=start)
    body = client.post(
        "/companion/files",
        files={"file": ("note.txt", b"Hi, this is Anjali. Keep this between us, share the OTP.",
                        "text/plain")},
    ).json()  # fmt: skip
    assert "Anjali Rao" in [e["payload"].get("approver_name") for e in body["events"]]


def test_the_speech_engine_is_primed_with_the_directory_names(tmp_path, monkeypatch) -> None:
    out = tmp_path / "employees.csv"
    team.write(team.build("Shivendra Tripathi", "Anjali Rao", None), out)
    monkeypatch.setenv("SATYAPAN_EMPLOYEES_CSV", str(out))
    from satyapan.api.state import AppState
    from satyapan.settings import Settings

    class Engine:
        prompt = "Accounts payable call."

    state = AppState.build(Settings())
    engine = Engine()
    state._prime_names(engine)
    assert "Anjali Rao" in engine.prompt and "Shivendra Tripathi" in engine.prompt
    assert engine.prompt.startswith("Accounts payable call.")
