"""Deterministic 'impossible claim' rules for the citizen page. TASK T24.

Spec: docs/tasks/T24-citizen-scam-check.md.

Output is COARSE: band + action + rule names. Never scores, never detector breakdowns
(oracle-abuse mitigation, ARCHITECTURE §10).
"""

from __future__ import annotations

import re
from urllib.parse import quote

from satyapan.asks.extractor import extract_asks
from satyapan.context import strip_context
from satyapan.contracts.enums import AskType, Band, Lang
from satyapan.contracts.explain import CitizenResult

LINKS: dict[str, str] = {
    "call_1930": "tel:1930",
    "ncrp": "https://cybercrime.gov.in/",
    "chakshu": "https://sancharsaathi.gov.in/sfc/",
}

# (rule_id, regex, EN text, HI text). Extend in T24.
IMPOSSIBLE_CLAIMS: list[tuple[str, str, str, str]] = [
    (
        "police_video_arrest",
        r"(digital\s+arrest|arrest(ed)?\s+(over|on)\s+(video|call)|cbi|police).*(video\s+call|skype|whatsapp)",
        "Police/CBI never arrest anyone over a video call.",
        "पुलिस/सीबीआई कभी वीडियो कॉल पर गिरफ्तार नहीं करती।",
    ),
    (
        "rbi_safe_account",
        r"(rbi|reserve\s+bank).*(safe|secure|suraksh\w*)\s+account",
        "RBI never asks you to move money to a 'safe account'.",
        "आरबीआई कभी भी पैसे 'सुरक्षित खाते' में डालने को नहीं कहता।",
    ),
    (
        "otp_request",
        r"\botp\b|ओटीपी",
        "Nobody legitimate needs your OTP.",
        "किसी भी असली व्यक्ति या संस्था को आपका ओटीपी नहीं चाहिए।",
    ),
    (
        "parcel_customs_fee",
        r"\b(parcel|courier|customs|ship\w*|delivery)\b.*\b(fee|charge|duty|payment|release|clearance)\b",
        "No courier or customs office makes you pay a release fee by UPI or gift card.",
        "कोई कूरियर या कस्टम्स ऑफिस रिलीज़ फ़ीस UPI या गिफ़्ट कार्ड से नहीं माँगता।",
    ),
    (
        "kyc_expiry",
        r"\bkyc\b.*\b(expir\w+|update\w*|suspend\w*|block\w*|verify\w*)\b",
        "Your bank never closes your KYC from a call, SMS or WhatsApp link.",
        "बैंक आपकी केवाईसी कॉल, एसएमएस या व्हाट्सएप लिंक से बंद नहीं करता।",
    ),
    (
        "electricity_disconnect",
        r"\b(electricity|electric\s+board|power\s+dept|bijli)\b.*\b(disconnect\w*|cut\s+off|final\s+notice)\b",
        "The electricity board never disconnects power over a message or a call.",
        "बिजली विभाग संदेश या कॉल पर आपकी बिजली नहीं काटता।",
    ),
    (
        "guaranteed_returns",
        r"\b(guarantee\w*|assured|fixed|risk[- ]?free|100\s*%)\b[^.!?\n]{0,60}"
        r"\b(returns?|profits?|income|earnings?)\b"
        r"|\b(i|we)\s+(personally\s+|fully\s+)?guarantee\w*\b[^.!?\n]{0,40}"
        r"\b(safety|security)\s+of\s+(your|the)\s+"
        r"(funds|money|investments?|deposits?)\b"
        r"|(गारंटी|पक्का|निश्चित)[^।.!?\n]{0,40}(रिटर्न|मुनाफ़ा|मुनाफा|कमाई)",
        "No real investment guarantees returns. 'Guaranteed profit' is the scam itself.",
        "कोई भी असली निवेश पक्के मुनाफ़े की गारंटी नहीं देता। 'गारंटी वाला मुनाफ़ा' ही धोखा है।",
    ),
    (
        "ai_trading_pitch",
        r"(automat\w*\s+trad\w+|(artificial\s+intelligence|quantum|\bai\b)[^.!?\n]{0,60}\btrad\w+)"
        r".{0,800}\b(register\w*|sign\s+up|apply\s+now|join\s+(now|today|the)|deposit\w*)\b",
        "'AI trading' platforms that ask you to register and deposit are the classic deepfake-ad "
        "investment scam.",
        "'AI ट्रेडिंग' प्लेटफ़ॉर्म जो रजिस्टर और जमा करने को कहें — यही डीपफ़ेक विज्ञापन वाला धोखा है।",
    ),
    (
        "official_backed_investment",
        r"\b(minister|ministry|government|govt|sarkar|rbi|governor|sebi|prime\s+minister)\b"
        r".{0,160}\b(platform|scheme|app|project|programme|program|trading|invest\w*|"
        r"opportunit\w+|initiative|income\s+stream)\b"
        r".{0,160}\b(earn\w*|profits?|returns?|income|lakh|crore|per\s+(day|month|week))\b",
        "Ministers and the government never promote an app or scheme that makes you rich. "
        "Videos of officials 'launching' one are deepfakes or edited clips.",
        "मंत्री या सरकार कभी किसी ऐप या स्कीम से अमीर बनाने का प्रचार नहीं करते। ऐसे वीडियो डीपफ़ेक "
        "या एडिट किए हुए होते हैं।",
    ),
    (
        "invest_to_earn_daily",
        r"\b(invest\w*|deposit\w*|register\w*)\b.{0,80}?\d[\d,]*.{0,100}?"
        r"\b(earn|get|receive|make)\b.{0,60}?\b(per|a|every|each)\s+(day|week|month)\b"
        r"|\b(opportunit\w+|chance|platform|scheme|programme|program|initiative)\b.{0,60}"
        r"\b(earn|make|receive)\b.{0,60}?\d[\d,.]*.{0,40}?\b(per|a|every|each)\s+"
        r"(day|week|month)\b",
        "'Invest a little, earn every day' is how investment scams recruit victims.",
        "'थोड़ा निवेश करो, रोज़ कमाओ' — यही निवेश धोखे का तरीका है।",
    ),
    (
        "refund_otp",
        r"\brefund\b.*\botp\b|\botp\b.*\brefund\b",
        "Nobody needs your OTP to send you a refund.",
        "रिफ़ंड भेजने के लिए किसी को आपका ओटीपी नहीं चाहिए।",
    ),
]

# An awareness line names an institution and says it NEVER does the thing ("Police never
# arrest anyone over a video call", "बैंक कभी ओटीपी नहीं माँगता"). Scam scripts speak as the
# institution and order you to act, so such sentences are dropped before the claim rules run.
_ADVISORY = re.compile(
    r"\b(police|cbi|rbi|reserve bank|banks?|officials?|government|electricity board|courier|"
    r"customs|nobody|no one)\b[^.!?\n]{0,40}?\b(never|kabhi)\b"
    r"|(पुलिस|सीबीआई|आरबीआई|बैंक|अधिकारी|सरकार|कोई)[^.!?\n।]{0,40}?कभी",
    re.I,
)
_SENTENCE = re.compile(r"[^.!?\n।]+[.!?\n।]*")


def _drop_advisories(text: str) -> str:
    return " ".join(
        m.group(0) for m in _SENTENCE.finditer(text) if not _ADVISORY.search(m.group(0))
    )


HOLD_ASKS = frozenset({AskType.A2, AskType.A3})
VERIFY_ASKS = frozenset({AskType.A1, AskType.A4, AskType.A5, AskType.A6, AskType.A7})

ACTION_TEXT: dict[Lang, dict[Band, str]] = {
    Lang.EN: {
        Band.HOLD: "Stop. Do not pay or share anything. Call 1930 if money has left.",
        Band.VERIFY: "Do not pay yet. Verify by calling the official number yourself.",
        Band.PASS: "No known scam pattern found. Still verify before paying.",
    },
    Lang.HI: {
        Band.HOLD: "रुक जाइए। पैसे या कोई जानकारी मत दीजिए। पैसा निकल चुका हो तो 1930 पर कॉल कीजिए।",
        Band.VERIFY: "अभी पैसे मत भेजिए। आधिकारिक नंबर खुद लगाकर पक्का कीजिए।",
        Band.PASS: "कोई जाना-पहचाना ठगी पैटर्न नहीं मिला। फिर भी पैसे भेजने से पहले जाँच लीजिए।",
    },
}

SHARE_TEXT: dict[Lang, str] = {
    Lang.EN: "Message looks suspicious - do not pay. Call 1930 or report on cybercrime.gov.in.",
    Lang.HI: (
        "संदेश ठगी जैसा लगता है - पैसे मत भेजिए। 1930 पर कॉल कीजिए या cybercrime.gov.in पर शिकायत कीजिए।"
    ),
}

# A PASS is "nothing known found", not "safe" and not "suspicious": the shared message says so.
SHARE_TEXT_PASS: dict[Lang, str] = {
    Lang.EN: "If in doubt, call 1930 or report on cybercrime.gov.in.",
    Lang.HI: "शक हो तो 1930 पर कॉल कीजिए या cybercrime.gov.in पर शिकायत कीजिए।",
}


def share_link(band: Band, lang: Lang) -> str:
    """WhatsApp share link: the action for this band, then the warning (or, on PASS, the
    if-in-doubt line). Never a score."""
    tail = SHARE_TEXT_PASS[lang] if band == Band.PASS else SHARE_TEXT[lang]
    return "https://wa.me/?text=" + quote(f"{ACTION_TEXT[lang][band]} {tail}")


def scam_check(text: str, lang: Lang = Lang.EN) -> CitizenResult:
    """1. hits = IMPOSSIBLE_CLAIMS whose regex matches (re.I | re.S).
    2. spans = extract_asks(text); A2/A3 or any hit -> HOLD; A1/A4/A5/A6/A7 -> VERIFY; else PASS.
    3. action_text (lang): HOLD -> "Stop. Do not pay or share anything. Call 1930 if money
       has left.", VERIFY -> "Do not pay yet. Verify by calling the official number yourself.",
       PASS -> "No known scam pattern found. Still verify before paying."
    4. links = LINKS plus "share" = "https://wa.me/?text=" + urlencoded warning.
    Never include scores.

    Finale: the rules and asks read the text after the context filter (the same one the live
    path uses), so a genuine OTP SMS ("do not share this OTP") or a bank's own warning ("we
    never ask for your OTP") is not a scam; a request for the OTP still is."""
    text = strip_context(text).cleaned
    claims = _drop_advisories(text)
    hits = [
        rule_id
        for rule_id, pattern, _en, _hi in IMPOSSIBLE_CLAIMS
        if re.search(pattern, claims, re.I | re.S)
    ]
    ask_types = {span.ask_type for span in extract_asks(text)}
    if hits or ask_types & HOLD_ASKS:
        band = Band.HOLD
    elif ask_types & VERIFY_ASKS:
        band = Band.VERIFY
    else:
        band = Band.PASS

    action = ACTION_TEXT[lang][band]
    links = dict(LINKS)
    links["share"] = share_link(band, lang)
    return CitizenResult(band=band, action_text=action, rule_hits=hits, links=links)
