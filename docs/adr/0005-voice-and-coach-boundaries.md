# ADR-0005: On-device cue speech by default; optional, separately consented remote voice

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** prototype implementation team
- **Related:** PRD §6, §10; AC-08, AC-11, AC-12

## Context

Cues must be audible and timely without bundling third-party recorded audio or requiring a cloud service. Voice input must support bounded commands and load/effort entry, with safe fallbacks when speech is unavailable. Optional online speech/LLM features must be opt-in and never corrupt live state.

## Decision

- **Cue output:** `assets/audio/cues.manifest.json` is the single source of cue texts/priorities/max durations (15 cues). Default playback uses on-device TTS via `expo-speech` (device voice) through `DeviceCuePlayer`, driven by `CueScheduler`; light haptics accompany cues. Optional local-only generation with macOS `say`/`afconvert` (`scripts/generate-cues.sh`) is untracked and not redistributable; no third-party audio is committed. Muting stops speech/queues; tracking-lost and phase changes prune stale cues.
- **Voice input:** grammar parsing is deterministic and bounded (`voice/grammar.ts`). Device keyboard/dictation/typed fallback is always available. Optional remote STT (`VOICE_PROVIDER=external` + `VOICE_API_KEY` on backend) is enabled only when the mobile build flag requests it, the user has given external-voice consent, sync is enabled, and a backend URL is configured. `useSpeechInput` records a short clip with `expo-audio`, stops/ducks cue playback first (half-duplex), uploads base64 to `/v1/voice/stt`, and deletes the temporary recording; raw audio is not persisted.
- **Coach:** deterministic offline answers (`src/services/localCoach.ts`) use only the minimized confirmed-set context attached to the request; they include a fixed limitation notice, give an immediate stop/seek-professional message for pain questions, never invent observations, and never diagnose. Optional LLM answers use the same contract with schema validation and immediate local fallback on any failure. No conversation is available while a set is active.
- **External speech endpoints:** `/v1/voice/tts` and `/v1/voice/stt` return `501 VOICE_NOT_CONFIGURED` unless external voice is configured; no hidden fallback provider is used.

## Consequences

- Default offline training has voice cues without network or bundled audio licensing issues.
- TTS voice quality/latency and speech recognition accuracy depend on the device/OS voice and are not verified here without physical devices.
- The optional external paths are thin adapters with explicit consent gates; they need real credentials/device testing before being claimed as working end-to-end.
