# AI Strength Coach (prototype)

On-device strength-coaching prototype for **Barbell Back Squat**, **Flat Barbell Bench Press**, and **Conventional Barbell Deadlift** (side view only). It estimates pose landmarks locally with MediaPipe, runs a deterministic motion/rule engine, persists training data locally with SQLite, and offers an optional user-run local backend for sync and opt-in AI/speech.

> **Status — read this first.** This repository implements the full M0–M6 codebase, automated tests, local backend, native module source, and documentation. However, **real-device pose/camera/voice/sync verification has not been run in the build environment**, and **iOS native code has not been compiled** (no Xcode/simulator/device). Android debug compilation succeeded. There is **no accuracy or safety validation** against real labeled video yet. See [`docs/implementation-report.md`](docs/implementation-report.md), [`docs/validation.md`](docs/validation.md), and [`docs/blockers.md`](docs/blockers.md).

No AWS, Vercel, Supabase, or other cloud service is required. Core functionality works offline with no credentials.

## What is included

- **Mobile app** (`apps/mobile`): Expo SDK 58 development build with Expo Router. Tabs: **Train**, **Analyze**, **History**, **Settings**. Dark graphite + electric-lime design tokens; status states use text/icons in addition to color.
- **Real native pose integration** (`apps/mobile/modules/pose-camera`): local Expo module using CameraX/MediaPipe `tasks-vision` on Android and AVFoundation/MediaPipeTasksVision on iOS, for live camera landmarks and 15 Hz video-file analysis. No fabricated landmarks in real modes.
- **Deterministic engine** (`packages/domain`): geometry/quality/calibration, session state machine, squat/bench/deadlift rep rules, observations with coverage, cue scheduler, voice grammar/numbers, progression policy v1.
- **Contracts** (`packages/contracts`): Zod schemas, API error envelope, sync/media/coach/voice payloads, and pinned version strings.
- **Synthetic test fixtures** (`packages/test-fixtures`): deterministic kinematic sequences labeled `SYNTHETIC_TEST_FIXTURE`, for unit tests only.
- **Local backend** (`apps/api`): Fastify 5 + SQLite (`better-sqlite3`), migrations, pairing-token auth, opt-in sync, media upload/delete, local deterministic coach, optional OpenAI-compatible LLM/voice adapters.
- **Scripts/assets**: model download/verification, optional local cue generation, provenance manifests.
- **Docs**: ADRs in `docs/adr/`, implementation plan, validation report, demo checklist, blockers, implementation report.

## Requirements and pinned versions

| Tool | Version / notes |
|---|---|
| Node.js | 24.x line (`.nvmrc` = 24); `engines` accepts `>=22 <26`. Verified locally on Node v25.9.0. |
| pnpm | **10.34.5** (`packageManager` pinned) |
| TypeScript | 6.0.3 |
| Expo SDK | 58.1.4, React Native 0.88.2, React 19.3.0, Expo Router 58.1.1 |
| Testing | Vitest 5.1.2, Jest 30.5.2 / jest-expo 58.0.17, Testing Library React Native 14.1.1 |
| Backend | Fastify 5.12.10, better-sqlite3 13.2.0, Zod 4.6.7 |
| Android native | JDK **17**, Android SDK with **platform 37.0**, **build-tools 37.0.0** (compileSdk 37), minSdk 31, NDK 27.1.12297006, CMake 3.22.1, Gradle wrapper |
| iOS native | macOS with **full Xcode ≥ 16.4** (deployment target 16.4), CocoaPods; Xcode command line tools alone are insufficient |

All direct dependencies are pinned exactly (no `^`/`~`); see `package.json` files and `pnpm-lock.yaml`.

### Native dependencies

- **MediaPipe model**: `pose_landmarker_lite.task` (float16)
  - Size: **5,777,746 bytes**
  - SHA-256: `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`
  - Source: `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task`
  - Version string: `pose_landmarker_lite/float16/1+sha256:59929e1d1ee9`
  - License/provenance: Apache-2.0 (Google AI Edge / MediaPipe). Manifest: `assets/models/manifest.json`.
- **iOS pod**: `MediaPipeTasksVision` **1.0.1** (Apache-2.0).
- **Android Maven**: `com.google.mediapipe:tasks-vision` **1.5.0**, CameraX **1.7.0**, lifecycle-runtime 2.11.1, coroutines-android 1.11.0.
- **Audio**: no third-party recorded audio is bundled. `assets/audio/cues.manifest.json` defines 15 cue texts; the default uses on-device TTS (`expo-speech`). An optional macOS-only generator (`scripts/generate-cues.sh`) can create untracked WAVs with the system voice for local experiments; those are not redistributable.

Model files are gitignored. Run `pnpm setup:models` (network required the first time) to fetch and verify them; it copies the verified model to `apps/mobile/assets/models/` so Metro can bundle it via `expo-asset`. Metro's `assetExts` includes `task`.

## Quick start (offline core, no backend)

```sh
# from repository root
pnpm install
pnpm setup:models        # fetch + verify pinned model, copy into mobile assets
pnpm verify:models       # checks sizes/hashes and cue manifest

pnpm typecheck
pnpm lint
pnpm test
pnpm test:integration    # real HTTP loopback integration test for API

# optional: examine fixture generation
pnpm generate:fixtures --help || pnpm generate:fixtures

# optional local backend (not needed for offline training)
pnpm dev:api

# mobile development build (requires native toolchain/device; Expo Go is NOT supported)
pnpm dev:mobile
pnpm android             # expo run:android
pnpm ios                 # expo run:ios (requires full Xcode)
```

`pnpm setup:models` supports `ASC_MODEL_CACHE=/path/to/dir` for offline reuse. If already verified files exist locally and there is no network, `ASC_OFFLINE=1` works when hashes match. If upstream bytes differ from the pinned hash, setup fails rather than accepting a different model.

### Mobile dev build notes

The app uses a local Expo module (`apps/mobile/modules/pose-camera`), which Expo Go cannot load. Build a development client:

```sh
cd apps/mobile
npx expo prebuild --clean          # generates untracked android/ and ios/
pnpm android                       # connected Android device/emulator (USB debugging)
pnpm ios                           # macOS + Xcode + signing for device/simulator
```

- **Android USB/SDK**: set `ANDROID_HOME` to your SDK path, accept licenses, install platform 37/build-tools 37, enable USB debugging on the device, confirm with `adb devices`. For local compilation only: `cd apps/mobile/android && ./gradlew :app:assembleDebug`. Debug builds use the default debug signing config; release signing requires your own keystore (never commit keys; `.gitignore` excludes `*.jks`, `*.p8`, `*.p12`, `*.mobileprovision`).
- **iOS signing**: open the generated Xcode workspace/project after `expo prebuild`, select your team/bundle identifier, and run on device. No signing credentials are included. iOS deployment target is 16.4.
- **Permissions**: camera (live pose/calibration), microphone (optional voice commands/notes), local network (optional paired backend), speech recognition (optional dictation). Permission strings are in `apps/mobile/app.json`. If camera/mic is denied, the UI explains why, offers manual logging/import fallback, and does not crash or repeatedly coerce.

### Optional local backend and LAN pairing

The API binds to **127.0.0.1:4000 by default**. Copy `.env.example` to `.env` at the repository root:

```sh
cp .env.example .env
# edit API_TOKEN to a long random value (or leave blank for ephemeral token printed by server)
pnpm dev:api
```

`.env` is loaded from the repository root (and optionally `apps/api/.env`); `DB_PATH` and `MEDIA_DIR` resolve relative to the repository root and are gitignored. Default SQLite DB: `apps/api/data/api.sqlite`; default media dir: `apps/api/data/media`.

For a phone to reach the backend over your LAN:
1. Set `HOST=0.0.0.0`, a stable `API_TOKEN`, and `SYNC_ENABLED=true` in `.env`.
2. Start `pnpm dev:api`; ensure the computer firewall allows TCP 4000.
3. Find the computer's LAN IP (e.g. `ipconfig getifaddr en0` on macOS; `<your-ip>`).
4. On the phone, open **Settings**, enter `http://<your-ip>:4000` and the same pairing token, then pair. The phone never talks to `/v1/*` without the Bearer token; health is unauthenticated.

Endpoints: `GET /health`, `POST /v1/coach`, `POST /v1/sync/batch`, `GET /v1/sync/changes?cursor=`, `PUT/GET/DELETE /v1/media/:id`, `POST /v1/voice/tts`, `POST /v1/voice/stt`. Errors use `{ code, message, retryable, requestId }`.

### Environment variables (`.env.example`)

- `HOST`, `PORT`, `API_TOKEN`, `DB_PATH`, `MEDIA_DIR`
- `SYNC_ENABLED=false` (default; core app works untouched)
- `RATE_LIMIT_MAX`, `COACH_RATE_LIMIT_MAX`
- `COACH_PROVIDER=local|llm`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `COACH_TIMEOUT_MS`
- `VOICE_PROVIDER=device|external`, `VOICE_BASE_URL`, `VOICE_MODEL_TTS`, `VOICE_MODEL_STT`, `VOICE_API_KEY`

Mobile build-time flags (`apps/mobile/.env.example`): `EXPO_PUBLIC_POSE_PROVIDER` (`real` default; `fixture` honored **only in `__DEV__`**), `EXPO_PUBLIC_COACH_PROVIDER` (`local` default), `EXPO_PUBLIC_VOICE_PROVIDER` (`device` default). External voice additionally requires user consent, sync enabled, and a paired backend. `COACH_PROVIDER=llm` on the backend is only used when the app has user AI consent, sync enabled, and a configured client; failures fall back locally with a limitation prefix.

### Local-only mode

Leave sync off / backend unconfigured. Live camera analysis, manual entry, video import (local files only), rest/review, history, export, delete, and on-device TTS cues work offline. No account, analytics, or cloud credential exists in the repo.

### Fixture mode (development/testing only)

`POSE_PROVIDER=fixture` (or `EXPO_PUBLIC_POSE_PROVIDER=fixture`) is accepted only when `__DEV__` and is displayed with an explicit "Development fixture mode" banner. It uses deterministic synthetic sequences from `packages/test-fixtures` labeled `SYNTHETIC_TEST_FIXTURE`. It is ignored in release builds; synthetic data is never silently substituted for real pose. Fixture outputs are not accuracy evidence.

## Tests and verification

```sh
pnpm test                 # domain (79) + API unit (21) + mobile (58)
pnpm test:integration     # 1 HTTP integration test
pnpm lint                 # tsc --noEmit across workspace
pnpm typecheck            # tsc --noEmit across workspace
```

See [`docs/validation.md`](docs/validation.md) for exact observed output and the list of unverified physical-device/corpus items. CI workflow `.github/workflows/ci.yml` runs TS lint/typecheck/tests/integration plus an Android debug build job (Ubuntu + Android SDK); see workflow comments. Android debug compilation was verified locally; CI has not been run from this environment.

## Project layout

```
apps/
  api/                 Fastify local backend, SQLite migrations, tests
  mobile/
    app.json           Expo config, permissions, plugins
    modules/pose-camera/  local Expo module: Android Kotlin + iOS Swift + JS bridge
    src/
      app/             Expo Router routes (tabs + workout/history flows)
      components/      shared UI, coach panel, review panel, video player
      db/              expo-sqlite schema/migrations + repository
      providers/       real/fixture/unavailable pose, cue player, speech, coach
      services/        engine controllers, analysis, sync, export, media, API client
      state/           live session store
      theme/           color/typography/spacing tokens
      __tests__/       Jest mobile tests
packages/
  contracts/           Zod schemas + shared constants
  domain/              pure TS engine, rules, progression, voice, cues
  test-fixtures/       synthetic kinematic fixtures
assets/
  models/manifest.json + fetched pose_landmarker_lite.task (gitignored)
  audio/cues.manifest.json
scripts/
  setup-models.mjs, verify-models.mjs, generate-cues.sh
docs/
  adr/, implementation-plan.md, validation.md, demo-checklist.md,
  implementation-report.md, blockers.md
```

## Architecture and design decisions

- Pure domain logic never imports React Native/Expo/network/filesystem; same engine consumes live and file frames.
- Native module emits only compact landmark records/progress, never pixel buffers.
- Manual/auto arming rules, anti-false-rep logic, quality gating, cue priority/cooldown/stale suppression, and user-confirmed progression proposals live in domain code with tests.
- SQLite is local-first; sync is opt-in, idempotent via outbox/idempotency keys, append-only server change log, explicit conflict reporting; media upload requires separate consent and server recomputes size/hash + checks ISO-BMFF `ftyp`.
- Backend auth is a single local pairing token for a personal LAN server; it is **not** production multi-user auth. Do not expose it to the public internet.

See `docs/adr/0001`–`0006` for context/consequences.

## Optional keys and providers

- `LLM_API_KEY`: OpenAI-compatible chat endpoint for optional `/v1/coach`; local coach remains the default.
- `VOICE_API_KEY`: OpenAI-compatible TTS/STT for optional `/v1/voice/*` when `VOICE_PROVIDER=external`; otherwise endpoints return `501 VOICE_NOT_CONFIGURED`.
- Never commit `.env` or keys. Missing keys simply leave optional features disabled or return explicit errors; core offline training is unaffected.

## Troubleshooting

- **`Native pose module is unavailable`**: you are in Expo Go or a build without the local module. Build a development client (`expo prebuild` + `expo run:android|ios`); or use manual logging/import. Do not use fixture mode for real training decisions.
- **Model missing/hash mismatch**: run `pnpm setup:models` with network or `ASC_MODEL_CACHE`; `pnpm verify:models` must print `OK` for both model copies and cue manifest. A mismatch means upstream bytes differ from the pinned manifest; do not bypass verification.
- **Android compileSdk error**: install SDK platform 37.0 and build-tools 37.0.0 (`sdkmanager "platforms;android-37.0" "build-tools;37.0.0"`), ensure JDK 17 and `ANDROID_HOME`. `expo prebuild --clean` if native dir is stale.
- **iOS build fails / Xcode missing**: Xcode command-line tools alone cannot build; install full Xcode ≥16.4, run `xcode-select`, accept license, install pods. iOS code is unverified here.
- **Phone can't reach backend**: confirm `HOST=0.0.0.0`, firewall allows 4000, phone and computer on same network, use `http://<LAN-IP>:4000` (no path), and token matches. For iOS local-network permission, allow the prompt. Do not use `localhost` from the phone.
- **Sync returns disabled**: set `SYNC_ENABLED=true` in `.env` and restart API.
- **Voice not configured**: remote endpoints require `VOICE_PROVIDER=external` + `VOICE_API_KEY`; otherwise type/dictate via device keyboard.
- **Port 4000 in use**: set `PORT` in `.env` and update the phone's backend URL.
- **Prebuild / pods issues**: remove generated untracked `apps/mobile/android` / `apps/mobile/ios` and rerun `expo prebuild --clean`; never hand-edit generated folders expecting tracked changes.

## Known limits and deferred work

- **Not verified on physical devices**; iOS not compiled; real pose accuracy, cue timing, recording coexistence, battery/thermal behavior, LAN sync/media, external providers, and UI E2E are untested. See `docs/validation.md`.
- No labeled real-video corpus or per-lift precision/recall. Observations are experimental rule-based proxies, not validated coaching or medical advice. No form/safety score is produced by design.
- One subject (`numPoses = 1`) side view only; unsupported codecs/angles should surface clear errors or `NOT_ASSESSED` rather than fabricated results.
- Cue audio defaults to OS TTS quality (device voices vary); no bundled licensed voice bank.
- Prototype-grade local backend auth/media validation; no TLS, accounts, retention policy, or production hardening.
- A real demo requires physical iOS + Android devices and the checklist in `docs/demo-checklist.md`.

## License / provenance

Model: MediaPipe Pose Landmarker Lite, Apache-2.0 (see `assets/models/manifest.json`). No third-party recorded cue audio is bundled. Source code in this prototype is provided as-is for the engineering task.
