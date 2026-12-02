"""Who Satya asks you to verify with comes from the evidence and the directory, never a default
name: a message from a colleague names that colleague; a bank SMS names nobody."""

from __future__ import annotations

from typing import Any


def _session(client: Any) -> None:
    r = client.post(
        "/companion/session/start",
        json={"version": "1", "consent": True, "source": "user_selected_email"},
    )
    assert r.status_code == 200, r.text


def _file(client: Any, text: str) -> dict[str, Any]:
    r = client.post("/companion/files", files={"file": ("note.txt", text.encode(), "text/plain")})
    assert r.status_code == 200, r.text
    return r.json()


def test_a_named_colleague_is_the_one_to_verify_with(client) -> None:
    _session(client)
    body = _file(client, "Hi, this is Arjun Nair. Keep this between us and share the OTP now.")
    approvers = [e["payload"].get("approver_name") for e in body["events"]]
    assert "Arjun Nair" in approvers


def test_a_bank_sms_names_no_colleague(client) -> None:
    _session(client)
    body = _file(
        client, "Dear customer, your KYC expires today. Share the OTP to keep your account."
    )
    approvers = [e["payload"].get("approver_name") for e in body["events"]]
    assert approvers and all(a is None for a in approvers)


def test_the_user_at_the_desk_is_never_their_own_approver(client) -> None:
    _session(client)  # the test client acts as emp_priya
    body = _file(client, "Priya, this is urgent: share the OTP, keep it confidential.")
    approvers = [e["payload"].get("approver_name") for e in body["events"]]
    assert "Priya Sharma" not in approvers


def test_amounts_said_on_a_call_are_read_in_indian_units() -> None:
    from satyapan.api.companion.service import _amount_said

    assert _amount_said("transfer 48 lakh rupees to a new escrow account") == 4_800_000
    assert _amount_said("send ₹4,50,000 now") == 450_000
    assert _amount_said("Rs. 2.5 crore today") == 25_000_000
    assert _amount_said("call me at 9876543210") is None
