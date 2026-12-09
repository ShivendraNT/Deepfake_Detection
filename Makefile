# Satyapan — one-command workflows.
# Uses `uv` by default. Without uv, activate your venv and run e.g. `make check RUN=`
RUN ?= uv run
# Your own team (make demo-team): every engine started here uses it; tests never do.
TEAM_CSV := $(wildcard .cache/team/employees.csv)
TEAM_ENV := $(if $(TEAM_CSV),SATYAPAN_EMPLOYEES_CSV=$(abspath $(TEAM_CSV)),)
ALERTS_JSON := $(wildcard .cache/team/alerts.json)
TEAM_ENV += $(if $(ALERTS_JSON),SATYAPAN_ALERTS_FILE=$(abspath $(ALERTS_JSON)),)
T ?=
# Satya's ears: mlx-whisper on Apple Silicon, faster-whisper everywhere else.
ifeq ($(shell uname -s)-$(shell uname -m),Darwin-arm64)
ASR_EXTRAS ?= --extra asr --extra asr-mac
else
ASR_EXTRAS ?= --extra asr
endif

.PHONY: app demo-team demo-phone preflight lab lab-lan lab-setup lab-ui forensics-models demo-dataset demo-dataset-check lab-benchmark examine scan help sync asr video voice video-models doctor demo-audio testkit testkit-check redteam live live-personal check ci lint fmt typecheck test task run demo-data schemas status judge dry-run oob-check console-test ext-test clean

help:
	@echo "== Satyapan Forensic Lab (SUTRAM 2026, PS2) =="
	@echo "make lab-setup     install the lab (Python deps + video/voice/speech/forensic models)"
	@echo "make lab           start the lab on http://127.0.0.1:8000/lab (dashboard + API)"
	@echo "make demo-dataset  build the investigation dataset locally (data/forensics/demo)"
	@echo "make demo-dataset-check  verify the dataset files against manifest hashes"
	@echo "make lab-benchmark run the lab on the dataset and score it against ground truth"
	@echo "make examine F=dir batch-examine files/folders from the terminal (+ PDF report)"
	@echo "make lab-ui        rebuild the dashboard (needs Node; the built copy is committed)"
	@echo "make app           start Satya (desktop); it starts and supervises its own engine"
	@echo "make demo-phone   buzz the approver's phone (push / SMS) when Satya asks"
	@echo "make preflight     is this laptop ready for the demo? (one line per part + the fix)"
	@echo "== Satya consumer companion (previous round) =="
	@echo "make sync          install core + dev deps (uv)"
	@echo "make check         lint + format check + typecheck + all tests (run before every commit)"
	@echo "make ci            every surface: Python + desktop + OOB console + extension"
	@echo "make test          all tests (task tests skip until their task is implemented)"
	@echo "make task T=T07    run ONLY task T07's acceptance tests, strict (no skipping)"
	@echo "make run           start the API on http://127.0.0.1:8000 (docs at /docs)"
	@echo "make asr           install Satya's local speech engine + download the model (once)"
	@echo "make video         install the face check (video deepfakes) + verify its models"
	@echo "make voice         build + install the voice-clone model (needs torch once)"
	@echo "make demo-team YOU=.. BOSS=.. [COLLEAGUE=..]  your own names in the demo call (RESET=1 undoes)"
	@echo "make demo-audio    generate the labelled DEMO REPLAY call (synthetic voice, once)"
	@echo "make testkit       build the local media test kit (.cache/testkit, never committed)"
	@echo "make testkit-check scan the local test kit with every installed detector"
	@echo "make redteam       run the 30-sample injection red-team on local Ollama"
	@echo "make doctor        check the speech engine is ready and fast enough on this laptop"
	@echo "make live          start the API for a live demo (no auto-reload, model warmed up)"
	@echo "make demo-data     regenerate data/demo fixtures + schemas and validate them"
	@echo "make status        print the task board from docs/STATUS.md"
	@echo "make judge         score the detector stack + check a judge's own input"
	@echo "make dry-run       automated end-to-end rehearsal (real app, fake speech)"
	@echo "make oob-check     check the approver phone page over HTTP (engine must be running)"

sync:
	uv sync --inexact

# Once per laptop, before the demo (needs internet the first time).
asr:
	uv sync --inexact $(ASR_EXTRAS)
	$(RUN) python scripts/asr_check.py

# The face check for video calls (docs/VIDEO_DEEPFAKE.md). Windows without make:
#   uv run python scripts/satya.py video
video:
	uv sync --inexact --extra video --extra ocr
	$(RUN) python scripts/video_models.py

# The voice-clone check (docs/VOICE_DEEPFAKE.md): builds model.onnx from the pinned XLS-R
# revision and logreg_prob.onnx from config/voice_head.json, checks them against PyTorch and
# installs both in extension/models/. Needs torch once (CPU wheel is fine).
voice:
	uv sync --inexact --extra audio --extra voice-build
	$(RUN) python -m research.voice.export --install

video-models:
	$(RUN) python scripts/video_models.py

doctor:
	$(RUN) python scripts/asr_check.py

# Before going on stage: everything the five-minute demo needs, one line each.
preflight:
	$(RUN) python scripts/preflight.py

# Buzz the approver's phone: make demo-phone PHONE=98xxxxxxxx [SMS=1] | TEST=1 | RESET=1
demo-phone:
	$(RUN) python scripts/set_demo_phone.py $(if $(PHONE),--phone "$(PHONE)",) $(if $(SMS),--sms,) \
	  $(if $(TEST),--test,) $(if $(RESET),--reset,)

# Your own names in the demo: make demo-team YOU="..." BOSS="..." [COLLEAGUE="..."] | RESET=1
demo-team:
	@if [ -n "$(RESET)" ]; then $(RUN) python scripts/set_demo_team.py --reset; \
	else $(RUN) python scripts/set_demo_team.py --you "$(YOU)" --boss "$(BOSS)" \
	  $(if $(COLLEAGUE),--colleague "$(COLLEAGUE)",) && \
	  SATYAPAN_EMPLOYEES_CSV=$(CURDIR)/.cache/team/employees.csv $(RUN) --with piper-tts python scripts/make_replay_audio.py; fi

demo-audio:
	$(TEAM_ENV) $(RUN) --with piper-tts python scripts/make_replay_audio.py

# Real-world-shaped media for every Satya path. Writes to .cache/testkit (git-ignored);
# the repository never contains audio/video. See docs/TESTKIT.md.
testkit:
	$(RUN) --with piper-tts python scripts/make_testkit.py

testkit-check:
	$(RUN) python scripts/satya.py scan .cache/testkit --out .cache/testkit/report

# Measured injection red-team on the local Ollama (llama3.1:8b by default). Writes
# results/redteam.json; the 0-bands-lowered property is structural, the echo/rejection
# rate is the empirical number. Never quote the structural 0 as model accuracy.
redteam:
	$(RUN) python scripts/redteam.py --llm ollama

lint:
	$(RUN) ruff check .
	$(RUN) ruff format --check .

fmt:
	$(RUN) ruff format .
	$(RUN) ruff check --fix .

typecheck:
	$(RUN) mypy

test:
	$(RUN) pytest

task:
	@if [ -z "$(T)" ]; then echo "Usage: make task T=T07"; exit 2; fi
	$(RUN) pytest --task $(T) -v

check: lint typecheck test
	@echo "make check: ALL GREEN"

ci: check
	$(RUN) python scripts/judge_kit.py --no-write
	$(RUN) python scripts/dry_run.py --runs 1 --no-write
	cd desktop && npm run typecheck && npx vitest run && npm run build
	cd console && npm test && npm run build
	cd extension && node --test tests/*.test.mjs
	@echo "make ci: ALL SURFACES GREEN"

run:
	$(TEAM_ENV) $(RUN) uvicorn --app-dir src satyapan.api.app:app --reload --host 0.0.0.0 --port 8000

# Demo day: no --reload (a saved file must never restart the engine mid-call). 0.0.0.0 so the
# approver's phone on the same hotspot can open http://<laptop-ip>:8000/oob.
live:
	$(TEAM_ENV) SATYAPAN_ASR_WARMUP=1 $(RUN) uvicorn --app-dir src satyapan.api.app:app --host 0.0.0.0 --port 8000

# The consumer journey: alerts speak to a person on their own call (docs/JUDGES.md §9).
live-personal:
	$(TEAM_ENV) SATYAPAN_PROFILE=personal SATYAPAN_ASR_WARMUP=1 $(RUN) uvicorn --app-dir src satyapan.api.app:app --host 0.0.0.0 --port 8000

demo-data:
	$(RUN) python scripts/make_demo_data.py
	$(RUN) python scripts/export_schemas.py
	$(RUN) python scripts/decision_relevance.py

# Judges' kit / any files: one verdict per file, offline, nothing kept. make scan F=kit/
scan:
	$(RUN) python -m satyapan.check_cli $(F)

schemas:
	$(RUN) python scripts/export_schemas.py

status:
	@sed -n '/^| ID/,/^$$/p' docs/STATUS.md

judge:
	$(RUN) python scripts/judge_kit.py

dry-run:
	$(RUN) python scripts/dry_run.py

oob-check:
	$(RUN) python scripts/oob_http_check.py

console-test:
	cd console && npm install && npm test

ext-test:
	cd extension && node --test tests/*.test.mjs

clean:
	rm -rf .pytest_cache .mypy_cache .ruff_cache vault_data

# ---------------------------------------------------------------- Satya desktop (one command)
# The app finds this checkout, starts the engine itself (virtualenv / uv), restarts it if it
# crashes and stops it on quit. An engine already running (make run / make live) is reused.
app:
	@test -d desktop/node_modules || (cd desktop && npm ci --no-audit --no-fund)
	cd desktop && npm run dev

# ---------------------------------------------------------------- Satyapan Forensic Lab
lab-setup:
	uv sync --inexact --extra video --extra audio --extra ocr $(ASR_EXTRAS) --extra forensics --extra forensics-build --extra voice-build
	$(RUN) python scripts/video_models.py || true
	$(RUN) python -m research.video.export_gend || true
	$(RUN) python -m research.voice.export --install || true
	$(RUN) python scripts/forensics_models.py
	$(RUN) python scripts/video_models.py || true  # re-check now that GenD is installed

forensics-models:
	$(RUN) python scripts/forensics_models.py

lab:
	$(TEAM_ENV) $(RUN) uvicorn --app-dir src satyapan.api.app:app --host 127.0.0.1 --port 8000

# Serve the lab to other machines on the LAN (cyber-cell server). There is no login yet:
# only on a trusted, isolated network.
lab-lan:
	$(TEAM_ENV) $(RUN) uvicorn --app-dir src satyapan.api.app:app --host 0.0.0.0 --port 8000

lab-ui:
	cd lab && npm install && npm run build

demo-dataset:
	$(RUN) python scripts/build_demo_dataset.py

demo-dataset-check:
	$(RUN) python scripts/build_demo_dataset.py --check

lab-benchmark:
	$(RUN) python scripts/lab_benchmark.py

examine:
	@if [ -z "$(F)" ]; then echo "Usage: make examine F=path/to/files [REPORT=1]"; exit 2; fi
	$(RUN) python -m satyapan.forensics.cli $(F) $(if $(REPORT),--report,)
