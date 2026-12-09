# Stage setup: the night before

Everything the presentation laptop needs, in order, with a check after each part. Part A is
for a coding agent (Claude Code) on the laptop; part B needs a person (phone, accounts, OS
permission prompts, rehearsal). Do both the night before; at the venue only part C.

Values in `<angle brackets>` are yours. Never commit them: names, the phone number and the
Twilio keys go only into `.cache/team/` (git-ignored). Downloaded videos go outside the repo.

---

## Part A — the agent does this (about 45 min, mostly downloads)

Run from the project folder. Stop and report if any step fails; do not edit tests or
`src/satyapan/policy/` to make something pass.

### A1. Tools (macOS; the demo laptop is a Mac)

```bash
xcode-select --install || true          # git + make (skip if already installed)
brew install uv ffmpeg node@20           # Python manager, media decoding, desktop app
```

Check: `uv --version`, `ffmpeg -version`, `node --version` (20 or newer), `make --version`.
Windows instead: `winget install astral-sh.uv Gyan.FFmpeg OpenJS.NodeJS.LTS GnuWin32.Make`
(or use `uv run python scripts/satya.py <command>` where `make` is missing).

### A2. The code

```bash
git fetch origin claude/peaceful-babbage-cv9arb
git checkout claude/peaceful-babbage-cv9arb
git pull
```

### A3. Engine, models and desktop app (needs internet, ~4 GB)

```bash
make lab-setup          # Python deps + face, voice, speech and forensic models
cd desktop && npm ci && cd ..
```

Check: the last lines of `make lab-setup` say each model is ready, including
`video check ready (gend_clip_l14.onnx)`.

### A4. Your names and the demo call

```bash
make demo-team YOU="<your full name>" BOSS="<boss full name>" COLLEAGUE="<colleague full name>"
```

Check: it prints `call script: <boss> calling <you>` and writes `.cache/replay/cfo_call_en.wav`.

### A5. Phone alerts

```bash
make demo-phone PHONE=<your 10-digit mobile>
```

Check: it prints an ntfy topic (`satya-…`). Give that topic to the person (part B2).
Optional SMS (only if the person made a Twilio account, B3): `make demo-phone SMS=1`; it asks
for the Account SID, Auth token and Twilio number (the token is not shown while typed).

### A6. Forensic Lab demo data

```bash
make demo-dataset
```

### A7. The real deepfake videos (outside the repo)

```bash
mkdir -p ~/SatyaDemo && cd ~/SatyaDemo
curl -L -o musk_scam_ad.mp4 "https://archive.org/download/youtube-s-boRXkZPQE/s-boRXkZPQE.mp4"
curl -L -o freeland_scam_ad.mp4 "https://archive.org/download/new-platform-youtube-version-2-may-27/Freeland%20deepfake%20youtube%20%20version%202%20May%2027.mp4"
shasum -a 256 *.mp4
cd -
```

Check the hashes (the files the results below were measured on):

| File | SHA-256 starts with | Tested result |
|---|---|---|
| `musk_scam_ad.mp4` | `a6ee76be1a2c7ae2` | Lab: SYNTHETIC, strong (face 0.98). Satya: VERIFY |
| `freeland_scam_ad.mp4` | `8efdf75dcc9c3ac8` | Lab: SUSPICIOUS. Satya: VERIFY |

Copy both to the Desktop so they can be dragged onto Satya on stage.

### A8. Tests and readiness

```bash
make check                                           # all Python tests, lint, types
cd desktop && npm run typecheck && npx vitest run && cd ..
make preflight                                       # one line per demo part
make demo-phone TEST=1                               # the phone should buzz (after B2)
```

Check: `make check` and vitest end green; every `make preflight` line is OK (optional lines
may say why they are off; "Wi-Fi address for phone approvals" needs the hotspot from B4).

### A9. Report back

Tell the person: the preflight output, the ntfy topic, and anything that failed.

---

## Part B — the person does this (about 45 min)

### B1. macOS permissions
1. `make app`. When asked, allow **Screen & System Audio Recording** for the app (System
   Settings ▸ Privacy & Security). This is how Satya hears the other side of a call; he never
   uses the microphone. Quit and reopen the app after allowing.
2. Allow incoming connections if the firewall asks (the phone reaches the laptop on port 8000).

### B2. Phone push (free)
Install **ntfy** (App Store / Play Store). Tap **+**, enter the topic from A5, subscribe.
Allow its notifications, and turn off Do Not Disturb on the phone for the demo. Then on the
laptop: `make demo-phone TEST=1` — the phone must buzz with *Satya needs your answer*.

### B3. Real SMS (optional)
twilio.com ▸ free trial ▸ verify your own mobile number ▸ get a Twilio phone number ▸ copy
Account SID and Auth token from the console ▸ have the agent run `make demo-phone SMS=1`, or run
it yourself. Test with `make demo-phone TEST=1`. Trial SMS to India can be slow or filtered:
keep the push as the main alert.

### B4. Network
Use your phone's **hotspot** for the laptop (venue Wi-Fi often blocks phone-to-laptop
traffic). With the laptop on the hotspot: tray ▸ Presenter ▸ **Let an approver's phone on this
Wi-Fi confirm**. Notebook (double-click Satya) ▸ Now shows the Approver QR: scan it once, tap
**Tap once to turn on the alert sound**, leave that page open as the backup to the push.

### B5. Full rehearsal (do it twice, the second after a reboot)
Follow `docs/PRESENTER.md` and the stage script:
1. Click Satya ▸ Start watching ▸ accept consent.
2. Ctrl/Cmd+Shift+D: the demo call. Note when *Verify first* and *Hold this payment* appear.
3. Alert ▸ Verify with the approver ▸ the phone buzzes ▸ tap it ▸ *I did not request this* ▸
   the laptop shows *put on hold*.
4. Write the report pack ▸ five drafts appear.
5. Drag `musk_scam_ad.mp4` onto Satya ▸ VERIFY with the reasons.
6. Shift-drag it ▸ the Forensic Lab case opens ▸ wait for SYNTHETIC, strong. Note how long it
   took; on stage, open this finished case instead of waiting.

### B6. Display and recording
* Projecting through **screen sharing** (Zoom/Teams/a recorder)? Turn off tray ▸ Presenter ▸
  **Hide Satya from screen sharing & recordings**, or the audience will not see him. HDMI
  mirroring needs nothing.
* Record a **backup video** of the whole rehearsal (with the hide option off) and keep it on
  the Desktop.
* Battery charged, charger packed, auto-sleep off (System Settings ▸ Lock Screen: never while
  on power), notifications silenced (Focus ▸ Do Not Disturb), other apps closed.

---

## Part C — at the venue (10 min before)

1. Laptop on the phone hotspot, charger in, Do Not Disturb on (laptop **and** phone, but allow
   ntfy on the phone).
2. `make preflight` — all OK.
3. `make app` ▸ Presenter ▸ phone approvals on ▸ (screen sharing? hide option off).
4. `make demo-phone TEST=1` — the phone buzzes.
5. Open the approver page on the phone, tap the sound button, keep it open.
6. Shift-drag the Musk video once so the finished Lab case is in a browser tab.
7. Restart the app so the Notebook shows only what happens on stage; put Satya to sleep
   (Ctrl/Cmd+Shift+S).
8. Videos on the Desktop, backup recording ready, phone volume up.
