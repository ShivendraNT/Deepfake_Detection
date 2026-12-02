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
3. **Verify with the approver.** With phone approvals on (below), scan the Approver QR on a
   phone and confirm or deny the transaction out of band.
4. **Drop a file on Satya** — a voice note, a screenshot, an invoice PDF. Quick check in the
   bubble.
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
| Open the Forensic Lab (Ctrl/Cmd+Shift+F) | The investigator's dashboard on the same engine |
| Restart the engine / Open the engine log | Recovery without leaving the stage |

Hotkeys: wake/sleep Ctrl/Cmd+Shift+S · emergency stop Ctrl/Cmd+Shift+. · listen
Ctrl/Cmd+Shift+L · scan screen Ctrl/Cmd+Shift+K · check clipboard Ctrl/Cmd+Shift+Y ·
Notebook Ctrl/Cmd+Shift+U.

## If something goes wrong

* **Tray says "Engine not running"** → Presenter ▸ Open the engine log (last lines say why;
  usually `make lab-setup` was not run) → Presenter ▸ Restart the engine.
* **No captions** → Notebook ▸ *Ready for a live call?* shows which part is missing (speech
  engine, voice model, face model) and the command that fixes it.
* **Phone QR codes do nothing** → turn on *Let an approver's phone on this Wi-Fi confirm*; the
  phone and laptop must be on the same Wi-Fi (venue Wi-Fi often isolates clients: use a hotspot).
* Environment overrides: `SATYAPAN_API_URL` (use an engine elsewhere, never start one),
  `SATYAPAN_ROOT` (where the checkout is), `SATYAPAN_PYTHON` (which Python),
  `SATYAPAN_ENGINE_HOST` (bind address).
