# ADR-0003: Pure deterministic motion engine, fixed rule set, and no safety score

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** prototype implementation team
- **Related:** PRD §4–§7, §13; AC-04–AC-08, AC-18

## Context

The prototype must produce explainable, repeatable counts and observations for exactly three side-view lifts (`BACK_SQUAT`, `FLAT_BENCH`, `CONVENTIONAL_DEADLIFT`) without making clinical/form claims or turning pose estimation into an opaque black box. The same logic must run on live frames and imported files, and be testable with deterministic fixtures.

## Decision

- Keep all motion logic in `packages/domain` with no platform I/O:
  - Landmark normalization, side-view near-side mapping, mirroring/aspect-ratio handling and geometry helpers.
  - Quality/coverage scoring, calibration, smoothing, and a session finite-state machine (`READY`/calibration → `ARMED` → active → `END_PENDING`/`REVIEW`/`INTERRUPTED`).
  - `SET_STARTED` happens only after arming (manual start or departure in armed auto mode). Auto-end is a proposal (`END_PENDING`), never an automatic finalization; `dismissEndProposal` returns to active and restarts the inactivity window.
  - Per-lift rep rules in `rep/squat.ts`, `rep/bench.ts`, `rep/deadlift.ts`: squat and bench complete on return to the top; deadlift completes at the stable top of the ascent and does not double-count the return. Partial/incomplete attempts are recorded separately with `partial: true` and never inflate `detectedReps`.
  - Rule thresholds, config, and versions live in `config.ts`/`contracts` (`rules-v1`, `engine-config-v1`). All metrics carry coverage and a state of `OBSERVED`, `LIMITED`, or `NOT_ASSESSED`; insufficient coverage or unsuitable view yields no observation/cue rather than a guessed one.
  - No overall "form score", no safety/injury prediction, no cross-exercise metrics. Observations are limited to the clearly named side-view proxies in the PRD and are described with their coverage/limits.
- Cue orchestration lives in `audio/cueScheduler.ts`: priority `STOP_MUTE > TRACKING > COUNT > COACHING > REST`, per-rep/cooldown/stale-age suppression, phase invalidation via `onPhaseChanged`, tracking-loss filtering, and allowed-cue restriction when frame quality is not `GOOD`.
- Progression policy `progression-v1` (`packages/domain/src/progression.ts`, wired through `apps/mobile/src/services/session.ts`) produces reasoned proposals only: pain blocks load increases, uncertain/skipped effort cannot justify an increase, snap load down to increment, and nothing is persisted as decided until the user accepts/edits/skips. Human confirmation is always separate from automatic estimates.
- Voice grammar (`voice/grammar.ts`, `voice/numbers.ts`) parses bounded English commands and requires confirmation for ambiguous or consequential actions; no command changes engine/session state implicitly.

## Consequences

- Domain logic can be tested exhaustively without a device and replayed identically across live/file paths.
- Thresholds are provisional engineering choices, not clinically or biomechanically validated values. They require real labeled validation before any accuracy claim; observations are deliberately conservative and can be `NOT_ASSESSED` often.
- Adding a lift or metric requires explicit config/rules/tests rather than a generic tuning exercise.
