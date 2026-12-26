# Validation Report

Date: 2026-12-22 (environment: macOS arm64, Node v25.9.0, pnpm 10.34.5, JDK 17, Android SDK platforms 36 + 37.0, no Xcode/full SDK, no simulator, no physical device).

This report separates **what was actually executed** from **what was not run**. A subsequent [desktop benchmark](video-benchmark.md) measured set counts on 30 labeled videos. Device and event-level validation remain pending.

## 1. Automated checks actually run

| Command | Result |
|---|---|
| `pnpm verify:models` | **PASS** — `assets/models/pose_landmarker_lite.task` and `apps/mobile/assets/models/pose_landmarker_lite.task` both 5,777,746 bytes, SHA-256 `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`; `assets/audio/cues.manifest.json` has 15 cue definitions. |
| `pnpm --filter @asc/mobile typecheck` | **PASS** — no TypeScript errors (includes test files). |
| `pnpm lint` | **PASS** — all 5 workspace packages (`tsc --noEmit`). |
| `pnpm typecheck` | **PASS** — all 5 workspace packages. |
| `pnpm test` | **PASS** — domain: 6 files / **79 tests**; API unit: **21 tests** (integration file skipped as designed); mobile: 7 suites / **58 tests**; contracts and fixtures have no test files (exit 0). |
| `pnpm test:integration` | **PASS** — 1 HTTP integration test over a loopback socket (health, auth rejection, sync batch idempotent ack, changes feed). |
| `pnpm setup:models` / `node scripts/verify-models.mjs` | **PASS** — verified model copied into `apps/mobile/assets/models/` for Metro bundling. |
| `pnpm --filter @asc/mobile exec expo prebuild --platform android --no-install --clean` | **PASS** — generated `apps/mobile/android` (untracked). |
| `pnpm --filter @asc/mobile exec expo prebuild --platform ios --no-install` | **NOT RUN** — no full Xcode/CocoaPods environment verified. |
| `cd apps/mobile/android && ./gradlew :pose-camera:compileDebugKotlin --no-daemon` | **PASS** after fixing MediaPipe 1.5.0 API calls (`setModelAssetBuffer`, `detectForVideo`). |
| `cd apps/mobile/android && ./gradlew :app:assembleDebug --no-daemon` | **PASS** — debug APK produced at `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` (~406 MB debug, includes all ABIs/MediaPipe). Compile/packaging evidence only; app was **not launched**. |

### Mobile test suite detail (58 tests)

- `session.test.ts` — stored set builders, automatic vs confirmed reps, partial exclusion, coverage aggregation, rep/effort validation, load snapping, progression proposal persistence only after user decision, pain blocks increase, seeding, manual sets, synthetic fixture labeling.
- `analyze.test.ts` — deterministic `runFilePoseSamples` over synthetic presets for squat/bench/deadlift/partial/empty/shuffled/tracking-loss sequences, coverage bounds, no invented extra reps.
- `liveController.test.ts` — calibrate → arm → manual start → 3 counted reps, count cue texts, no start before arming, end/interrupt, inactivity auto-end proposal + dismissal restart, deterministic repeated output, fixture provider labeling.
- `formatExport.test.ts` — exact `0.45359237` lb conversion, missing values never shown as zero, units/durations/mode/effort/exercise/observation labels, CSV escaping and exclusion of drafts, CSV separate detected/confirmed columns, JSON export provenance and no tokens/paths.
- `localCoach.test.ts` — local provider limitation notice, pain stop response, confirmed-only counts, progression explanation, determinism, no invented observations, contract rejection, LLM gating and fallback with limitation prefix.
- `apiClient.test.ts` — URL normalization, unauthenticated health, Bearer auth, coach contract validation, `NOT_CONFIGURED`, API error envelope fields, invalid response handling, network error mapping, abort → `TIMEOUT`, STT payload shape, friendly error descriptions.
- `providerSelection.test.ts` — real vs unavailable pose selection, fixture only in dev, coach defaults to local, external voice consent/sync/URL gating.

### Domain test suite detail (79 tests)

- `geometry.test.ts` — known angles, zero vectors, mirrored/rotated coordinates, non-square aspect ratio, confidence/missing landmarks, timestamp behavior.
- `engine.test.ts` — FSM transitions, arm/start/end/interrupt, auto-end proposal, calibration failure, synthetic squat/bench/deadlift/partial/hold/cadence handling, out-of-order/duplicate samples, occlusion/reacquisition.
- `cueScheduler.test.ts` — priority ordering, per-rep/cooldown suppression, stale age drop, phase invalidation, tracking-loss filtering, mute/STOP behavior.
- `progression.test.ts` — decision-table branches, pain precedence, nulls, corrected reps, max load, rounding/units, first work set.
- `voice.test.ts` — English number parsing and bounded command grammar/ambiguity/confirmation behavior.
- `units.test.ts` — kg/lb conversion and load cleaning/snapping.

### API unit + integration coverage (21 + 1 tests)

- `/health` capability reporting, auth required on all `/v1/*`, sync disabled behavior, batch validation/idempotency, revision conflicts retaining server state, changes cursor pagination, media multipart size/hash/ISO-BMFF validation, parameterized media id traversal rejection, media get/delete, coach local answer, coach LLM config/fallback behavior, voice 501 when unconfigured, rate limiting, schema migration and persistence reopen, error envelope shape.

> Note: `apps/api/test/integration.test.ts` is skipped in the default `pnpm test` run via `describe.skipIf` and runs only with `pnpm test:integration` (`RUN_INTEGRATION=1`).

## 2. What is NOT validated

| Area | Status | Evidence needed |
|---|---|---|
| Real pose landmarks on iOS | **NOT RUN** | Xcode build + physical iOS device; calibrate, arm, live set, file import, recording. |
| Real pose landmarks on Android device | **NOT RUN** | Install APK on physical device/emulator; camera permission flow, live inference FPS/thermal, recording coexistence. |
| Real clip analysis for squat/bench/deadlift | **Desktop pilot complete** | [30 sets with reference counts](video-benchmark.md). Live and native file paths still need device testing. |
| Pose/rep accuracy | **Set counts only** | Labeled corpus (PRD §13.2: ≥20 clips/lift across ≥5 lifters; hold out ≥5/lift; ≥5 challenging clips/lift), annotated events, per-lift/mode/device precision/recall and latency. |
| Form observations validity | **NO EVIDENCE / EXPERIMENTAL** | Qualified coach review and inter-rater agreement; until then observations are experimental rule outputs, not validated coaching. |
| On-device speech cues & voice commands | **NOT RUN** | Device TTS audio, mute/cooldown timing, microphone permission, Bluetooth routing, dictation, optional external STT. |
| LAN sync and media upload from phone | **NOT RUN** | Real phone → computer server over LAN; token pairing, opt-in/opt-out, retry idempotency, separate video consent, remote delete status. |
| Optional LLM/TTS/STT external providers | **NOT RUN** | User-supplied keys and network; verify timeout, invalid response fallback, privacy notice. |
| Crash/background/rotation/interruption recovery on device | **NOT RUN** | Real app backgrounding, phone call, rotation, process kill/relaunch. |
| iOS native compile | **BLOCKED** | Full Xcode ≥16.4 + CocoaPods; current Swift files are unverified. |
| Accessibility/visual QA on device | **NOT RUN** | Screen reader/contrast/touch target checks and screenshots; tokens and non-color labels exist in code only. |

## 3. Planned labeled-corpus protocol (not yet executed)

When consented data is available:

1. Record adult volunteers performing comfortable, self-chosen loads for `BACK_SQUAT`, `FLAT_BENCH`, and `CONVENTIONAL_DEADLIFT` from the supported side view; no unsafe or failure testing for data collection.
2. Target at least 20 supported-view clips per lift (60 total) across at least 5 lifters with varied proportions, clothing, environments, tempo, lighting, and devices; hold out at least 5 clips per lift from any threshold tuning (prefer subject-separated splits). Add at least 5 separate challenging clips per lift (occlusion, spotter, frame exit, camera movement, partial/truncated set, rack handling).
3. Annotate actual rep counts and completion timestamps (squat/bench return, deadlift stable top), phase timestamps, and metric visibility with uncertainty. Qualitative form observations require qualified strength-coach review; non-expert labels are only for observable event counts/timing.
4. Keep clips and annotation manifests out of git unless explicit redistribution consent exists; store securely locally with no personal identifiers in fixture manifests.
5. Report per exercise, input mode, device, coverage band, and failure case: predicted vs annotated counts, false positives/negatives, exact-match count, timing error, and latency. Disable or mark unavailable any cue/metric that misses targets.
