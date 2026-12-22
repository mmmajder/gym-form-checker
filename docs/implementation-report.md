# Implementation Report

Date: 2026-12-22

## Summary

The repository contains the complete prototype source for M0–M6: Expo development-build mobile app (iOS + Android native module source), deterministic shared motion engine for all three lifts, local SQLite persistence, on-device cue/TTS and optional speech input, Fastify local backend with opt-in sync/media/coach routes, tests, manifests, scripts, ADRs, and docs.

**Verification is partial and reported honestly:**

- All pure TypeScript suites and local backend tests pass; Android debug APK **compiles** with the native module and MediaPipe dependency.
- **No physical iOS or Android device testing was possible.** iOS native code has never been compiled (no full Xcode). No real-video accuracy validation was performed.
- Therefore no claim is made that the app is verified cross-platform on real devices or that pose/rep/observation accuracy is validated.

## Working features by platform

Legend: **Implemented + automated tests** = logic verified without device; **Compiled** = Android build verified; **Unverified** = code exists but no compile/runtime verification in this environment.

| Area | Shared/Backend | Android | iOS |
|---|---|---|---|
| Monorepo, contracts, domain engine, fixtures | Implemented + automated tests | n/a | n/a |
| Local SQLite schema/migrations/repository | Implemented + API DB tests (server); mobile repository code typechecked | Unverified on device | Unverified on device |
| Native camera + MediaPipe live pose | n/a | Implemented; **Compiled** via `:pose-camera:compileDebugKotlin` + APK; runtime **unverified** | Implemented; **Unverified** (not compiled) |
| Native file video analysis (15 Hz, trim) | Engine path tested with synthetic samples | Implemented; **Compiled**; real decode/runtime **unverified** | Implemented; **Unverified** |
| Optional silent recording | n/a | Implemented (CameraX VideoCapture); **Compiled**; runtime **unverified** | Implemented (AVCaptureMovieFileOutput); **Unverified** |
| Squat / bench / deadlift rep rules | Implemented + domain tests + fixture analysis/live controller tests | Real-input verification **not run** | Real-input verification **not run** |
| Calibration/quality/FSM, auto-end proposal, interruption | Implemented + domain tests | Device UI **unverified** | Device UI **unverified** |
| Train/Analyze/History/Settings UI, review/rest/manual/summary/detail screens | Typechecked, pure service tests | UI not run on device | UI not run on device |
| On-device TTS cues, scheduler, mute/haptics | Scheduler tested; TTS adapter code typechecked | Audio **unverified** | Audio **unverified** |
| Voice grammar/numbers, typed fallback | Implemented + domain tests | n/a | n/a |
| Optional external STT/TTS | API returns 501 when unconfigured; config tests | STT path **unverified** | STT path **unverified** |
| Local deterministic coach | Implemented + mobile tests + API tests | n/a | n/a |
| Optional LLM coach fallback | Gating/fallback unit-tested; API route tested with local/no-key | Real provider **not run** | Real provider **not run** |
| Progression policy v1 (accept/edit/skip, pain/uncertainty guards) | Implemented + domain/mobile tests | Device UI **unverified** | Device UI **unverified** |
| Export CSV/JSON with provenance | Implemented + builder tests | Share sheet **unverified** | Share sheet **unverified** |
| Delete set/media, conflict handling | Implemented + API tests; mobile deletion code typechecked | Device flow **unverified** | Device flow **unverified** |
| Local backend auth, sync batch/changes, conflicts, media | Implemented + 21 unit tests + 1 integration test | Phone→LAN **unverified** | Phone→LAN **unverified** |
| Docs/ADRs/validation/demo checklist/CI | Written | n/a | n/a |

## Tests actually run (commands and observed results)

Environment: macOS arm64, Node v25.9.0, pnpm 10.34.5, JDK 17 (`/opt/homebrew/opt/openjdk@17`), Android SDK cmdline-tools with platforms android-36 + android-37.0 and build-tools 36.0.0 + 37.0.0.

| Command | Observed result |
|---|---|
| `pnpm verify:models` | PASS: model assets (root + mobile copy) size 5,777,746 and matching SHA-256; 15 cue definitions. |
| `pnpm lint` | PASS: all 5 packages. |
| `pnpm typecheck` | PASS: all 5 packages. |
| `pnpm test` | PASS: domain 6 files / 79 tests; API 21 passed (+ integration skipped in default run); mobile 7 suites / 58 tests. |
| `pnpm test:integration` | PASS: 1 HTTP integration test. |
| `pnpm --filter @asc/mobile exec expo prebuild --platform android --no-install --clean` | PASS (after updating iOS deployment target config to 16.4 and compileSdk to 37). |
| `./gradlew :pose-camera:compileDebugKotlin --no-daemon` | Initially failed with 3 Kotlin/MediaPipe API errors; fixed (`setModelAssetBuffer`, mutable landmark map, `detectForVideo`); then PASS. |
| `./gradlew :app:assembleDebug --no-daemon` | PASS after installing platform 37.0/build-tools 37.0.0 and compileSdk 37; produced `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` (~406 MB debug APK). |
| `xcodebuild -version` | FAILED/blocked: active developer dir is CommandLineTools; full Xcode not installed. |

Not run: `expo prebuild --platform ios`, CocoaPods install, iOS compile, any simulator/device run, Android device run, real-clip pose analysis, external provider calls.

## Physical-device verification

**None performed.** No iOS or Android device/emulator was available. The demo checklist in `docs/demo-checklist.md` is ready for that pass. Items requiring real-device evidence: camera framing/calibration, live and file pose accuracy per lift, rep counting precision/recall, tracking-loss behavior, recording + inference coexistence, thermal/FPS, TTS/voice/mic permissions, push-to-talk, LAN sync and media upload/delete, background/call/rotation interruption, accessibility.

## Known bugs / limitations / technical debt

1. **iOS Swift is uncompiled and may need API fixes.** It was written against MediaPipeTasksVision 1.0.1 patterns; check initializer signatures, event dispatcher usage, and `detect` vs `detectAsync` for live stream during first Xcode build. No iOS build has been validated.
2. **Android compiled only**; runtime behavior of CameraX `toBitmap`/rotation, `MediaMetadataRetriever` frame timing, MediaPipe delegate/CPU performance, and recording coexistence are untested on hardware. Multi-ABI APK is large (~406 MB debug) because debug includes all ABIs/native debug symbols; release ABI splits/App Bundle not configured.
3. **No accuracy evidence.** Rule thresholds are provisional; observations may often be `NOT_ASSESSED`. Deadlift/squat/bench rep logic tested only on synthetic fixtures.
4. **Mobile repository/SQLite paths not executed in tests** because there is no device test harness in this environment; only TypeScript-checked. Server SQLite migrations/reopen are tested.
5. **External LLM/TTS/STT** adapters are thin and untested against real providers; endpoints return 501 unless configured.
6. **Voice audio** uses OS TTS voice (quality/latency vary); no bundled licensed cue bank. Optional `generate-cues.sh` produces untracked local files only.
7. **Single-user LAN security**: bearer token only, optional cleartext HTTP for LAN development; not suitable for public internet.
8. **CI workflow** added but not executed in this environment; Android CI job may need runner SDK adjustments.
9. **Expo generated native folders** are untracked; `expo prebuild` regenerates them. Local `pose-camera` module is tracked under `modules/`.

## Acceptance criteria status (P0)

| AC | Status | Notes |
|---|---|---|
| AC-01 | **Partial** | Repo/setup/scripts/model pinning/migrations/tests/commands documented; Android build verified. iOS build not verified; real launch not run. |
| AC-02 | **Implemented, unverified** | Permission denial UI offers manual/upload and settings hint; no device test. |
| AC-03 | **Implemented, unverified** | Calibration/framing/quality states in code; no camera device test. |
| AC-04 | **Implemented + logic tested** | Arm/manual start once; fixture controller tests; no device. |
| AC-05 | **Implemented + logic tested** | Armed auto start, no unarmed start; fixture tests; no device. |
| AC-06 | **Implemented + synthetic tests** | Squat/bench/deadlift rules; no real clips/device. |
| AC-07 | **Implemented + synthetic tests** | Quality/tracking loss/partial review; no occlusion device test. |
| AC-08 | **Implemented + scheduler tests** | Local TTS adapter present; audio unverified on device. |
| AC-09 | **Implemented, unverified** | Import/trim/native analyzer code compiled on Android; no real clips. |
| AC-10 | **Implemented + unit tests** | Confirmed values separate, validation/effort/unit conversion tests; real voice unverified. |
| AC-11 | **Implemented + unit tests** | Rest timer/progression guards; device flow unverified. |
| AC-12 | **Implemented + unit tests** | Local coach default, gated LLM fallback; no active-set conversation; device/LLM unverified. |
| AC-13 | **Implemented, unverified** | Private media path/hash/delete logic; recording on device untested. |
| AC-14 | **Implemented, partially tested** | Persistence/recovery schema/repository; no restart device test. |
| AC-15 | **Implemented + API tests** | Opt-in sync/auth/idempotency/conflicts/media validation; phone LAN flow unverified. |
| AC-16 | **Implemented, unverified** | Interruption/cleanup paths in code; background/call/rotation device tests not run. |
| AC-17 | **Implemented + builder/API tests** | Export/delete logic and server deletion tested; share sheet/remote status on device unverified. |
| AC-18 | **Partial** | No fake landmarks in real modes, no form score, explicit `NOT_ASSESSED`/fixture labels; real QA/accuracy validation not performed. |

## Deferred requirements / next actions

1. Build and fix iOS on macOS with full Xcode; run both platforms on physical devices.
2. Execute `docs/demo-checklist.md`; record outcomes in `docs/validation.md`.
3. Collect consented labeled corpus per PRD §13.2 and measure per-lift/mode/device precision/recall, timing, failure cases; tune or disable unreliable cues/observations based on evidence.
4. Verify Android release build/performance and iOS pod integration; configure release signing and ABI strategy if distributing.
5. Test optional external LLM/TTS/STT with real private credentials and fallback/failure handling.
6. Run CI workflow and adjust Android CI SDK setup if needed.
7. Run accessibility and visual QA, plus on-device mobile database/E2E tests (e.g., Maestro/Detox) as follow-up.
