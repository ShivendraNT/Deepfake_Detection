"""Make the approver's phone buzz when Satya asks "Did you ask for this payment?".

    make demo-phone PHONE=98xxxxxxxx         # your number as the boss's phone on file + push
    make demo-phone PHONE=98xxxxxxxx SMS=1   # also a real SMS through your Twilio account
    make demo-phone TEST=1                   # send a test alert now
    make demo-phone RESET=1                  # turn phone alerts off

Everything stays on this laptop in .cache/team/ (git-ignored): the number goes into the local
employee directory as the CFO's `phone_on_file` (callback and OOB contacts only ever come from
the directory), and the alert settings into .cache/team/alerts.json. The message that leaves
the laptop says only that a payment is waiting for an answer, plus the link to the local page.

Push needs no account: install the free "ntfy" app and subscribe to the topic printed below.
SMS needs a Twilio account (the free trial can text your own verified number).
"""

from __future__ import annotations

import argparse
import csv
import getpass
import json
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import set_demo_team as team  # noqa: E402
from satyapan.adapters.phone_alert import AlertConfig, PhoneAlerts, e164  # noqa: E402
from satyapan.contracts.master import Employee  # noqa: E402

ALERTS = team.TEAM.parent / "alerts.json"


def read_rows(path: Path) -> list[dict[str, str]]:
    return list(csv.DictReader(path.open(encoding="utf-8")))


def set_boss_phone(phone: str, out: Path = team.TEAM) -> dict[str, str]:
    """Write `phone` as the CFO's phone_on_file in the local team directory (made if absent)."""
    number = e164(phone)
    if number is None or not number.startswith("+91") or len(number) != 13:
        raise SystemExit(f"not an Indian mobile number: {phone!r} (10 digits, e.g. 98xxxxxxxx)")
    rows = read_rows(out if out.is_file() else team.BASE)
    _, boss, _ = team.pick(rows)
    boss["phone_on_file"] = f"+91-{number[3:8]}-{number[8:]}"
    team.write(rows, out)
    return boss


def employee(row: dict[str, str]) -> Employee:
    return Employee(
        employee_id=row["employee_id"], name=row["name"], email=row["email"], title=row["title"],
        roles=row["roles"].split("|"), phone_on_file=row["phone_on_file"],
        is_senior_approver=row.get("is_senior_approver", "").lower() == "true",
    )  # fmt: skip


def load() -> dict[str, object]:
    try:
        return dict(json.loads(ALERTS.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return {}


def save(data: dict[str, object]) -> None:
    ALERTS.parent.mkdir(parents=True, exist_ok=True)
    ALERTS.write_text(json.dumps(data, indent=2), encoding="utf-8")
    ALERTS.chmod(0o600)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--phone", help="the approver's mobile (you, holding the boss's phone)")
    ap.add_argument("--sms", action="store_true", help="also send an SMS (asks for Twilio keys)")
    ap.add_argument("--test", action="store_true", help="send a test alert now")
    ap.add_argument("--reset", action="store_true", help="turn phone alerts off")
    a = ap.parse_args(argv)
    if a.reset:
        ALERTS.unlink(missing_ok=True)
        print("phone alerts off (the phone page still works by scanning the QR)")
        return 0
    data = load()
    if a.phone:
        boss = set_boss_phone(a.phone)
        print(f"{boss['name']} ({boss['title']}): phone on file set in {team.TEAM.name} (local)")
    data.setdefault("ntfy_topic", f"satya-{secrets.token_hex(6)}")
    if a.sms:
        print("Twilio keys (console.twilio.com > Account info). Nothing is shown or committed.")
        twilio = {
            "sid": input("  Account SID: ").strip(),
            "token": getpass.getpass("  Auth token: ").strip(),
            "from": input("  Your Twilio phone number (e.g. +1...): ").strip(),
        }
        if not all(twilio.values()):
            raise SystemExit("all three Twilio values are needed")
        data["twilio"] = twilio
    if a.phone or a.sms or not ALERTS.exists():
        save(data)
    config = AlertConfig.load(ALERTS)
    print(f"wrote {ALERTS.relative_to(team.ROOT)}")
    print(f"  push : install the free ntfy app, tap +, subscribe to  {config.ntfy_topic}")
    print(f"  SMS  : {'on (Twilio)' if config.sms_enabled else 'off (make demo-phone SMS=1)'}")
    print("  Restart the app (or make live) to use it.")
    if a.test:
        path = team.TEAM if team.TEAM.is_file() else team.BASE
        _, boss, _ = team.pick(read_rows(path))
        sent = PhoneAlerts(config).notify(employee(boss))
        print(f"  test sent via: {', '.join(sent) or 'nothing (check the topic / Twilio keys)'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
