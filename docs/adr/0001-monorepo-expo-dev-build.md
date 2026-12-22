# ADR-0001: pnpm monorepo with an Expo development build

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** prototype implementation team
- **Related:** PRD §3, §14, §15; AC-01

## Context

The prototype needs a cross-platform mobile app with real on-device pose inference, a small optional local backend, pure deterministic coaching logic, shared Zod contracts, and deterministic synthetic fixtures. The UI must not be a web camera demo or Expo Go toy: MediaPipe runs through custom native code that Expo Go cannot load.

## Decision

- Use a pnpm workspace with:
  - `apps/mobile` — Expo (React Native) development build using Expo Router, never Expo Go.
  - `apps/api` — Fastify 5 + SQLite local backend.
  - `packages/domain` — pure TypeScript geometry, quality, state machine, exercise rules, cue scheduler, voice grammar, progression policy. No React Native, Expo, filesystem, or network imports.
  - `packages/contracts` — Zod schemas, shared constants, model/rules/policy versions.
  - `packages/test-fixtures` — deterministic kinematic fixture generators, explicitly labeled `SYNTHETIC_TEST_FIXTURE`.
- Pin every direct dependency to an exact version (no `^`/`~`) and commit `pnpm-lock.yaml`. Node is pinned to the 24.x line via `.nvmrc` and `engines`.
- Use TypeScript strict mode with `noUncheckedIndexedAccess`; `pnpm typecheck` and `pnpm lint` are TS checks per package.
- New Architecture is enabled (`newArchEnabled: true`). Native capture and pose code live in a local Expo module `apps/mobile/modules/pose-camera` using the Expo Modules API.
- The app is fully usable offline without any cloud credentials. Model files are fetched/verified by `scripts/setup-models.mjs`, are not committed, and are referenced by exact size and SHA-256.

## Consequences

- Contributors need a local Expo prebuild + native toolchain for real camera/pose features; tests and pure logic do not need a device.
- Upgrading dependencies is a deliberate pinned change, not automatic.
- Expo Go cannot exercise native pose/camera features; JS explicitly reports the native module as unavailable instead of silently substituting fixture data.
- Generated native folders (`ios/`, `android/`) remain untracked and reproducible via prebuild; the local module source is tracked.
