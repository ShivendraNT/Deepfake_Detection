# Presenting Satyapan

Two faces of one local engine: **Satya**, the desktop companion that watches a payment call or
message as it happens, and the **Forensic Lab**, the investigator's workstation for evidence
after the fact. Both run offline on the presenter's laptop.

## Before you go on stage (once, with internet)

```bash
make lab-setup       # Python deps + models (~4 GB)
make demo-audio      # the labelled DEMO REPLAY call (synthetic voice)
make demo-dataset    # the Forensic Lab investigation case
```

### Your own names in the demo (optional)

The demo company is fictional. To have the deepfake call impersonate *your* boss and greet
*you*, run this on the presentation laptop:

```bash
make demo-team YOU="Shivendra Tripathi" BOSS="Anjali Rao" COLLEAGUE="Kabir Shah"
make demo-team RESET=1   # back to the fictional company
```

Only the names change: ids, roles, approver rights and the fake `*.example` contacts stay, so
policy and OOB-Confirm behave as before. It re-records the replay call with those names, and
every engine (`make run|live|lab`, the desktop app) then uses them: captions, the approver on
the alert, the phone page. Speech recognition is primed with the names so it spells them
right. The file lives in `.cache/team/` and is never committed. Restart the app afterwards.

### The approver's phone buzzes (optional)

So nobody has to scan a QR code mid-demo, Satya can nudge the approver's phone the moment he
asks *"Did you ask for this payment?"*:

```bash
make demo-phone PHONE=98xxxxxxxx         # your number as the CFO's phone on file + push alert
make demo-phone PHONE=98xxxxxxxx SMS=1   # also a real SMS (asks for your Twilio keys)
make demo-phone TEST=1                   # send a test alert now
make demo-phone RESET=1                  # off
```

* **Push (free, no account):** install the **ntfy** app, tap **+** and subscribe to the topic the
  command prints. The alert is urgent, with sound; tapping it opens the approval page.
* **SMS:** needs a Twilio account (the free trial texts your own verified number; Indian
  delivery from a trial number can take a minute or be filtered, so keep push as well).
* The message says only that a payment is waiting for an answer, plus the link: no amount,
  account or name leaves the laptop. The number lives only in `.cache/team/` (never committed).
* The link opens the page on this laptop, so the phone still needs the same Wi-Fi/hotspot and
  *Let an approver's phone on this Wi-Fi confirm* on. Restart the app after the command.
* Without any of this, the approver page works as before: open it once (scan the QR), tap
  *Tap once to turn on the alert sound*, keep it open; it rings and vibrates when Satya asks.

The whole night-before checklist (agent part + your part): [`STAGE_SETUP.md`](STAGE_SETUP.md).

Then, on the presentation laptop, the day before and again an hour before:

```bash
make preflight       # one line per part of the demo, with the command that fixes it
```

## Start

```bash
make app             # Windows without make: cd desktop && npm ci && npm run dev
```

Satya appears asleep in the corner. The app finds this checkout and starts the engine itself
(the project virtualenv, else `uv`, else the system Python), on another port if 8000 is busy,
and restarts it if it ever stops. An engine you already started (`make run`, `make live`) is
used as is. The tray line says what is happening: *Engine ready on :8000*.

## The five-minute story

1. **Click Satya → eye → Start watching.** He asks before he watches; nothing is captured
   before the consent card.
2. **Notebook (double-click Satya) → Play the demo call.** Live captions on this laptop; the
   asks are underlined as they are said; *Verify first* at ~9 s, *Hold this payment* at ~16 s
   with the exact quotes. The band comes from the policy engine, never from a model.
   When the call ends the alert stays up (Satya: *"Call over. Check this before you pay."*).
3. **Verify with the approver.** Satya names the person the caller claimed to be (from the
   employee directory, never a number from the call). With phone approvals on (below), scan the
   Approver QR on a phone and tap *I did not request this*: the desk shows *put on hold* within
   seconds. Then **Write the report pack**: five drafts (1930 script, bank email, NCRP helper,
   CERT-In email, BSA §63 Part A) with the amount and payee the caller asked for, marked as
   heard and unverified; they also appear in Notebook ▸ Reports.
4. **Drop a file on Satya** — a voice note, a screenshot, an invoice PDF — or copy a suspicious
   message and press **Ctrl/Cmd+Shift+Y**, or show it on screen and press **Ctrl/Cmd+Shift+K**.
   He quotes the tricks he found; *Check it properly* turns that into a policy verdict (Hold /
   Verify / nothing found) naming the colleague the message claims to be from, or, when no
   colleague is involved, the personal steps (safe reply, 1930, report).
5. **Shift-drop (or Alt-drop) the same file** — it opens as a Forensic Lab case in the browser:
   heatmaps, provenance, cross-exhibit links, a court-ready PDF with the BSA §63 draft.
   Or **Ctrl/Cmd+Shift+F** to open the Lab and press *Load demo case*.

## Presenter menu (tray ▸ Presenter)

| Item | What it does |
|---|---|
| Play the demo call (Ctrl/Cmd+Shift+D) | The labelled replay through the real pipeline |
| Replay clip | Pick another clip: any consented `*.wav` in `.cache/replay` (or `SATYAPAN_REPLAY_DIR`) |
| Hide Satya from screen sharing & recordings | On by default; turn off to record a backup video |
| Let an approver's phone on this Wi-Fi confirm | Restarts the engine on the LAN so the phone QR codes work |
| Show the sample cases in the Notebook | Off by default: the Notebook shows only what happened on stage. On: the 13 judge-kit cases |
| Open the Forensic Lab (Ctrl/Cmd+Shift+F) | The investigator's dashboard on the same engine |
| Restart the engine / Open the engine log | Recovery without leaving the stage |

Hotkeys: wake/sleep Ctrl/Cmd+Shift+S · emergency stop Ctrl/Cmd+Shift+. · listen
Ctrl/Cmd+Shift+L · scan screen Ctrl/Cmd+Shift+K · check clipboard Ctrl/Cmd+Shift+Y ·
Notebook Ctrl/Cmd+Shift+U.

**Notebook ▸ Settings ▸ At this desk** — who uses the laptop (from the employee directory);
calls, files and payments are checked as that person.

## If something goes wrong

* **You clicked before the engine was up** — Satya says *"Warming up my engine… one moment"*
  and carries on when it answers; nothing to do.
* **Tray says "Engine not running"** → Presenter ▸ Open the engine log (last lines say why;
  usually `make lab-setup` was not run) → Presenter ▸ Restart the engine.
* **No captions** → Notebook ▸ *Ready for a live call?* shows which part is missing (speech
  engine, voice model, face model) and the command that fixes it.
* **Phone QR codes do nothing** → turn on *Let an approver's phone on this Wi-Fi confirm*; the
  phone and laptop must be on the same Wi-Fi (venue Wi-Fi often isolates clients: use a hotspot).
* Environment overrides: `SATYAPAN_API_URL` (use an engine elsewhere, never start one),
  `SATYAPAN_ROOT` (where the checkout is), `SATYAPAN_PYTHON` (which Python),
  `SATYAPAN_ENGINE_HOST` (bind address).
