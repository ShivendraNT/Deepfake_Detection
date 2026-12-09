"""Put your own team into the demo: who sits at the desk, who the deepfake impersonates, and
the colleague the caller says to keep out of it.

    make demo-team YOU="Shivendra Tripathi" BOSS="Anjali Rao" COLLEAGUE="Kabir Shah"
    make demo-team RESET=1          # back to the fictional demo company

Writes .cache/team/employees.csv (git-ignored: names of real people never go into the repo).
The ids, roles, approver flags and the fake phone numbers / *.example e-mails of the demo
directory are kept, so policy, OOB-Confirm and tests behave exactly as before; only the names
change. Every engine started by `make run|live|lab` or by the desktop app then uses this file
(SATYAPAN_EMPLOYEES_CSV), and `make demo-audio` re-records the demo call with these names.
"""

from __future__ import annotations

import argparse
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data" / "demo" / "employees.csv"
TEAM = ROOT / ".cache" / "team" / "employees.csv"
NAME = re.compile(r"^[^\W\d_][\w .'\-]{0,60}$")


def roles(row: dict[str, str]) -> list[str]:
    return row["roles"].lower().split("|")


def pick(rows: list[dict[str, str]]) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    """The same three people the demo call uses (scripts/make_replay_audio.py: team())."""
    you = next(r for r in rows if "maker" in roles(r))
    seniors = [r for r in rows if r.get("is_senior_approver", "").lower() == "true"]
    fallback = seniors[0] if seniors else rows[-1]
    boss = next((r for r in seniors if r["title"].upper() == "CFO"), fallback)
    colleague = next(
        (r for r in rows if "checker" in roles(r) and r not in (you, boss)),
        next(r for r in rows if r not in (you, boss)),
    )
    return you, boss, colleague


def email_for(name: str, domain: str) -> str:
    local = re.sub(r"[^a-z0-9]+", ".", name.lower()).strip(".") or "user"
    return f"{local}@{domain}"


def build(you: str, boss: str, colleague: str | None, base: Path = BASE) -> list[dict[str, str]]:
    rows = list(csv.DictReader(base.open(encoding="utf-8")))
    r_you, r_boss, r_colleague = pick(rows)
    domain = r_you["email"].split("@", 1)[1]  # keep the demo's *.example domain
    names = {id(r_you): you, id(r_boss): boss}
    if colleague:
        names[id(r_colleague)] = colleague
    for row in rows:
        if id(row) in names:
            row["name"] = names[id(row)]
            row["email"] = email_for(row["name"], domain)
    seen = [r["name"].lower() for r in rows]
    if len(seen) != len(set(seen)):
        raise SystemExit("two people would have the same name: pick different names")
    return rows


def write(rows: list[dict[str, str]], out: Path = TEAM) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--you", help="who sits at the desk (the person Satya protects)")
    ap.add_argument("--boss", help="who the deepfake caller pretends to be (the CFO)")
    ap.add_argument("--colleague", help="the colleague the caller says to keep out of it")
    ap.add_argument("--reset", action="store_true", help="use the fictional demo company again")
    a = ap.parse_args(argv)
    if a.reset:
        TEAM.unlink(missing_ok=True)
        print("demo team reset: the engine uses data/demo/employees.csv again")
        return 0
    if not a.you or not a.boss:
        ap.error("give at least --you and --boss (or --reset)")
    for value in (a.you, a.boss, a.colleague):
        if value is not None and not NAME.match(value.strip()):
            ap.error(f"not a usable name: {value!r}")
    rows = build(a.you.strip(), a.boss.strip(), a.colleague.strip() if a.colleague else None)
    if TEAM.is_file():  # keep a phone number set with `make demo-phone`
        phones = {r["employee_id"]: r["phone_on_file"] for r in csv.DictReader(TEAM.open())}
        for row in rows:
            row["phone_on_file"] = phones.get(row["employee_id"], row["phone_on_file"])
    write(rows)
    you, boss, colleague = pick(rows)
    print(f"wrote {TEAM.relative_to(ROOT)}")
    print(f"  at the desk : {you['name']} ({you['title']})")
    print(f"  impersonated: {boss['name']} ({boss['title']}, approver on their own phone)")
    print(f"  kept out    : {colleague['name']} ({colleague['title']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
