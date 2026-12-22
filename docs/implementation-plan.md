# Implementation Plan and Milestone Status

This plan follows the mandatory milestone order in `AI_Strength_Coach_PRD.md` §15. A milestone marked **partial** means code exists but one or more exit-gate items could not be verified in this environment; details are in `docs/blockers.md` and `docs/implementation-report.md`.

| Milestone | Scope delivered | Gate status |
|---|---|---|
| **M0 — Bootstrap and feasibility** | pnpm monorepo; pinned Expo SDK 58 / RN 0.88 / React 19 / TypeScript 6 / Fastify / SQLite stack; Expo Router dev build config; local Expo module `modules/pose-camera`; permissions; SQLite schema + migrations; Jest/Vitest setup; model fetch/verify scripts; ADRs; CI workflow. | **Partial.** Android debug APK compiles including the native `pose-camera` module and MediaPipe dependency. Real landmarks on a physical device are **not verified** for either platform; iOS cannot be compiled here (no Xcode/simulator/device). |
| **M1 — Shared engine and squat vertical slice** | Contracts, landmark normalization/geometry, quality/calibration, session FSM, squat rules, live/manual/auto start, file import pipeline (`expo-document-picker` → native file analyzer → deterministic engine), review screen; fixture replay and golden-style tests. | **Code complete; deterministic tests pass.** Real-clip replay and live camera verification are **not run** (no real clips/devices). |
| **M2 — Bench and deadlift** | Bench (return-to-top) and deadlift (stable-top completion, no return double count) rep modules, exercise configs, side-view framing guidance, shared engine path. | **Code complete; deterministic tests pass.** Real live/file verification for each lift is **not run**. |
| **M3 — Training UX and persistence** | Train/Analyze/History/Settings tabs; workout/setup/calibrate/live/review/rest/manual/summary screens; workout and set detail; confirmed rep/effort/load editing; progression proposals accept/edit/skip; rest timer and coach; crash/interruption recovery; CSV/JSON export; delete with private media cleanup. | **Implemented and unit-tested at logic level.** No on-device UI/E2E or restart test was run. |
| **M4 — Voice** | Cue manifest (15 cues), `CueScheduler` priority/cooldown/stale suppression, on-device TTS cue player, haptics, mute, voice grammar/numbers, optional external STT push-to-talk path with half-duplex stop, bounded commands, typed fallback. | **Implemented; parser/scheduler unit tests pass.** Device audio routing, Bluetooth, mic permissions and real STT are **not run**; remote voice needs backend keys. |
| **M5 — Local backend + optional AI/sync** | Fastify API with SQLite migrations, `/health`, `/v1/coach`, `/v1/sync/batch`, `/v1/sync/changes`, `/v1/media/:id`, `/v1/voice/tts|stt`; bearer pairing token; error envelope; rate limits; opt-in sync outbox/conflicts; separate video-upload consent; local coach default; optional LLM adapter with fallback and 501 for unconfigured voice. | **Implemented; 21 API tests + HTTP integration test pass.** Mobile→backend sync/media over real LAN and external LLM/key flows are **not run**. |
| **M6 — Hardening and product polish** | Dark graphite/electric lime tokens, non-color status labels/icons, shared UI components, privacy/export/delete handling, provenance/version strings, README, ADRs, validation report, demo checklist, implementation report, CI workflow. | **Partial.** Automated gates pass; acceptance matrix and physical-device validation are **not complete**; see `docs/validation.md` and `docs/implementation-report.md`. |

## Architecture map

- `packages/contracts` — Zod schemas and shared constants (`MODEL_VERSION`, `RULES_VERSION`, `POLICY_VERSION`, `CONFIG_VERSION`, sync/media/coach/voice contracts).
- `packages/domain` — pure geometry, smoothing, quality, calibration, session FSM, engine, lift rules, progression policy, cue scheduler, voice grammar/numbers.
- `packages/test-fixtures` — deterministic kinematic generators and presets (`squatThreeReps`, `squatFiveReps`, `squatPartial`, `squatWithLoss`, `benchThreeReps`, `benchPartial`, `deadliftThreeReps`, `deadliftHipLead`, etc.), explicit synthetic label.
- `apps/mobile` — Expo Router app, providers (`real`/`fixture`/`unavailable` poses, cue player, speech input, coach), SQLite repository, services (live controller, file analysis, sync client, exports, media storage), native module source.
- `apps/api` — Fastify server + SQLite + media directory; loopback by default; optional LAN; auth and sync/media/coach/voice routes.
- `scripts` — model fetch/verify and optional local cue generation.
- `assets` — model/audio provenance manifests.

## Data flow

1. Live frames arrive from the native `PoseCameraView` or file frames from `analyzeVideoAsync`; both produce compact landmark frames.
2. `LiveController` / `runFilePoseSamples` calibrate, arm, ingest through the pure engine, and collect rep/observation/proposal events.
3. Cue events are filtered by `CueScheduler` and spoken on-device. Review persists confirmed values separately from automatic estimates.
4. Local progression policy produces proposals that stay `PROPOSED` until the user decides. History and export read persisted confirmed data with provenance.
5. Optional sync reads the outbox and sends metadata; video upload is a separate explicit action with separate consent. Barriers and retries are shown in Settings.

## Verification commands

From the repository root:

```sh
pnpm install
pnpm setup:models
pnpm verify:models
pnpm typecheck
pnpm lint
pnpm test
pnpm test:integration
```

See `docs/validation.md` for the exact results observed in this environment and `docs/blockers.md` for unverified items.
