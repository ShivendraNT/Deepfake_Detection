"""Celebrity / 'government-backed' investment-scam videos are flagged on what they say, by
pattern (guaranteed returns, an official 'launching' a platform, invest-and-earn-daily), never
by anyone's name; ordinary finance news and fund disclaimers are left alone."""

from __future__ import annotations

import pytest

from satyapan.citizen.rules import scam_check
from satyapan.contracts.enums import Band, Lang

SCAM = [
    (
        "Our Finance Minister launched a new government investment platform. Invest just 21,000 "
        "rupees and earn 15 lakh per month.",
        "official_backed_investment",
    ),
    ("This trading app gives guaranteed returns of 300 percent.", "guaranteed_returns"),
    ("Register with 5000 and receive 2000 every day.", "invest_to_earn_daily"),
    ("नई स्कीम में गारंटी वाला रिटर्न मिलेगा", "guaranteed_returns"),
    # the Chrystia Freeland deepfake ad (2024), as transcribed by the lab
    (
        "Christia Freeland, the Minister of Finance of Canada, presents an exclusive opportunity "
        "to earn up to 7,000 Canadian dollars per week.",
        "official_backed_investment",
    ),
    (
        "an exclusive opportunity to earn up to 7,000 Canadian dollars per week",
        "invest_to_earn_daily",
    ),
]
CLEAN = [
    "The finance minister presented the Union Budget in Parliament today.",
    "Mutual fund investments are subject to market risks. Past returns are no guarantee.",
    "The government launched a new highway project in Gujarat.",
    "Banks increasingly use artificial intelligence for algorithmic trading, analysts say.",
    "Deposit insurance guarantees the safety of your funds up to five lakh rupees.",
]


@pytest.mark.parametrize(("text", "rule"), SCAM)
def test_investment_scam_scripts_are_held(text: str, rule: str) -> None:
    result = scam_check(text, Lang.EN)
    assert result.band == Band.HOLD and rule in result.rule_hits


@pytest.mark.parametrize("text", CLEAN)
def test_news_and_disclaimers_are_not_flagged(text: str) -> None:
    hits = scam_check(text, Lang.EN).rule_hits
    rules = {
        "guaranteed_returns",
        "official_backed_investment",
        "invest_to_earn_daily",
        "ai_trading_pitch",
    }
    assert not rules & set(hits)
