# Environment Blockers and Unverified Work

These are the concrete constraints observed while building this repository. They are repeated in the validation/report docs and must not be read as passing verification.

## 1. iOS cannot be built or run in this environment

- `xcodebuild` is present only through Command Line Tools: `xcode-select: error: tool 'xcodebuild' requires Xcode, but active developer directory '/Library/Developer/CommandLineTools' is a command line tools instance`.
- There is no Xcode installation, iOS simulator, signing identity, or physical iOS device attached.
- Consequences:
  - `expo prebuild --platform ios` / CocoaPods install / `xcodebuild` / `expo run:ios` were **not** executed.
  - `apps/mobile/modules/pose-camera/ios/PoseCameraModule.swift`, `PoseCameraView.swift`, and `PoseFileAnalyzer.swift` are hand-written against the pinned APIs and have **not been compiled**. They may contain Swift/MediaPipe API adjustments needed once Xcode is available.
  - iOS live camera, file import, recording, microphone permissions, and TTS routing are **unverified**.

## 2. No physical Android device or emulator

- Android SDK command-line tools, platform 36/37.0, build-tools 36/37, NDK, and cmake are installed; no AVD/system image or USB device is attached.
- What was verified: `expo prebuild --platform android` succeeds, `:pose-camera:compileDebugKotlin` succeeds, and `./gradlew :app:assembleDebug` produces `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` (debug build, compile verification only).
- What was **not** verified: app launch, CameraX permission/start, MediaPipe inference on device, live/file pose accuracy, recording + inference coexistence, thermal/performance behavior, audio/TTS/haptics, push-to-talk, LAN sync/media upload, Android UI on device.

## 3. No real labeled video corpus or calibration data

- No consented real clips were supplied. All deterministic tests use explicitly labeled synthetic kinematic fixtures or directly constructed samples.
- Therefore no rep-count precision/recall, timing error, observation reliability, or pose accuracy claim can be made. Thresholds are provisional engineering values.

## 4. No backend keys or mobile-to-LAN network test

- No external LLM or speech API credentials were provided. `/v1/coach` with LLM and `/v1/voice/*` with external voice are unit/integration tested only with local or unconfigured behavior; real provider requests were not made.
- The API was exercised on loopback via tests. A physical phone syncing to a computer over LAN, idempotent retry across a network failure, and remote media upload/delete were not exercised end-to-end.

## Remediation path

1. Open the repo on macOS with full Xcode ≥16.4, run `pnpm install`, `pnpm setup:models`, `pnpm --filter @asc/mobile exec expo prebuild --platform ios`, `pod install`, and compile the workspace; fix any Swift/MediaPipe API mismatches.
2. Connect physical iOS and Android devices, build development clients, and execute `docs/demo-checklist.md`.
3. Collect the validation corpus described in PRD §13.2 and fill `docs/validation.md` with per-lift, per-device, per-mode results.
4. Configure optional external providers only in a local untracked `.env` and test fallback/failure paths on a device.
