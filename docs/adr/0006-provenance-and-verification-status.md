# ADR-0006: Provenance, fixtures, and honest verification status

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** prototype implementation team
- **Related:** PRD §13, §14, §15.2; AC-18

## Context

A prototype can easily overstate accuracy or verification by presenting synthetic landmarks as real results or by claiming cross-platform validation that never ran. The PRD requires explicit evidence, provenance, and disclosure of gaps.

## Decision

- Every synthetic fixture is labeled `SYNTHETIC_TEST_FIXTURE`; fixture providers are only selectable in development builds and the UI displays a visible "Development fixture mode" banner/card. Fixture unit tests are not accuracy evidence.
- Model/audio provenance is tracked in `assets/models/manifest.json` and `assets/audio/cues.manifest.json`; model versions (`modelVersion`, `rulesVersion`, `policyVersion`, `configVersion`) are attached to stored sets and exports.
- Exports include confirmed data and provenance but never tokens, local file paths, raw landmarks, or video bytes.
- `docs/validation.md` records exactly which automated tests ran and their results, plus the not-run real-device/labeled-corpus validation. `docs/implementation-report.md` reports working features per platform, known bugs, deferred work, and blockers without fabricated logs.
- Android compilation (`:app:assembleDebug`) is evidence of buildability only, not runtime pose accuracy. iOS remains explicitly unverified in this environment because Xcode/simulator/device are unavailable.

## Consequences

- The repo can be evaluated on what is actually demonstrated: deterministic logic, API behavior, and Android compilation.
- Until physical-device testing and a consented labeled corpus exist, no claims of pose accuracy, cue reliability, sync reliability on a phone, or App Store readiness are made.
