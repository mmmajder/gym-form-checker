# ADR-0002: Local Expo module for MediaPipe pose, CameraX/AVFoundation capture, and file analysis

- **Status:** Accepted; iOS compilation/runtime unverified (see docs/blockers.md)
- **Date:** 2026-12-20
- **Deciders:** prototype implementation team
- **Related:** PRD §3.1, §3.2, §4, §15.1; AC-03, AC-07, AC-09

## Context

The product requires real, on-device pose landmarks from live camera frames and imported video files for all three supported lifts, with no cloud dependence and no fabricated pose data. Capture + inference + optional silent recording must coexist. CameraX and AVFoundation have different lifecycle, orientation, and frame-delivery models, and MediaPipe has separate native artifacts.

## Decision

- Implement one local Expo module, `apps/mobile/modules/pose-camera`, exposing:
  - `PoseCameraModule`: `isAvailable`, `setModelPath`, `requestCameraPermission`, `analyzeVideoAsync`, `cancelVideoAnalysis`, and progress events.
  - `PoseCameraView`: native preview, landmark inference, status/error events, optional recording start/stop.
- Keep the JS seams `PoseProvider`, `CaptureProvider`, and `VideoPoseProvider`; real, fixture, and unavailable providers are selected explicitly in `src/providers/selection.ts`.
- **Live path (Android):** CameraX `Preview` + `ImageAnalysis` (keep-latest backpressure, ~15 Hz throttle, one inference in flight) + optional `VideoCapture<Recorder>` (HD with fallback), feeding MediaPipe Pose Landmarker in `LIVE_STREAM` mode. **Live path (iOS):** `AVCaptureSession` + `AVCaptureVideoDataOutput` + `AVCaptureMovieFileOutput`, feeding Pose Landmarker in `.liveStream` mode.
- **File path:** Android decodes via `MediaMetadataRetriever.getScaledFrameAtTime` at the requested trim window and step (default 15 Hz); iOS uses `AVAssetImageGenerator` inside the trim window. Both run MediaPipe in `VIDEO` mode (`detectForVideo` on Android; iOS bridge written against the same pattern but not compiled here). Long side is bounded to 960 px to stabilize inference cost.
- **Cross-bridge contract:** only compact landmark frames (`timestampNs`, upright `width`/`height`, `rotationDeg`, `subjectId`, 33 landmarks with visibility/presence) and progress events cross the bridge. Pixel buffers never do.
- Pin MediaPipe model by URL/content:
  - `pose_landmarker_lite.task`, 5,777,746 bytes, SHA-256 `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`.
  - `modelVersion`: `pose_landmarker_lite/float16/1+sha256:59929e1d1ee9`.
  - iOS CocoaPod `MediaPipeTasksVision` 1.0.1; Android `com.google.mediapipe:tasks-vision:1.5.0`; CameraX 1.7.0.
- Model delivery: `scripts/setup-models.mjs` verifies the pinned file, copies it into `apps/mobile/assets/models/`, and Metro's `assetExts` includes `task`. `resolvePoseModelPath()` uses `expo-asset` to resolve the bundled asset to a local path; Android reads the file into a direct `ByteBuffer` via `BaseOptions.setModelAssetBuffer`, iOS passes `modelAssetPath`. Model files are gitignored and never fetched at runtime.
- Never silently substitute synthetic fixtures. `POSE_PROVIDER=fixture` is honored only when `__DEV__`; in release it resolves to an explicit unavailable state. Native module absence also resolves to explicit unavailable/manual logging.

## Consequences

- The same deterministic engine consumes frames from live camera and imported files; only the provider and `source` differ.
- Native verification is environment-dependent. In this environment the Android debug APK compiled successfully after fixing API mismatches (`setModelAssetBuffer`, `detectForVideo`) and compileSdk 37; iOS has no Xcode/simulator/device and remains unverified until built on a Mac with Xcode.
- This module is a prototype: no performance/delegate benchmarking on physical devices has been run, no thermal/battery validation has been done, and pose quality/accuracy has not been validated against a real labeled corpus.
