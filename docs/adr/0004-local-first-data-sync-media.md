# ADR-0004: Local-first SQLite data, append-only opt-in sync, and private media

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** prototype implementation team
- **Related:** PRD §8–§10; AC-13–AC-17

## Context

Core training must work fully offline with no account. Optional sync to a user-run local backend must be explicit, idempotent, conflict-tolerant, and separately consented for metadata and video. User videos are sensitive and must stay app-private unless the user opts into upload.

## Decision

- **On-device store:** `expo-sqlite` with versioned SQL migrations (`src/db/schema.ts`), including profiles, workouts, sets, reps, observations, media metadata, proposals, coach messages, outbox, sync metadata, and conflicts. Repository functions in `src/db/repository.ts` perform all reads/writes; delete operations cascade and queue outbox tombstones. Interrupted live sets are retained for recovery/review.
- **Private media:** videos live only under the app documents sandbox (`asc-media/`); temporary recordings under cache (`asc-recordings/`). Imports are copied atomically (`.part` → rename), hashed with SHA-256, and path-validated before playback/deletion. Disabled recording stores no video; deleting a set deletes only its private media and then the set records.
- **Backend:** Fastify 5 with `better-sqlite3`, schema migrations, loopback bind by default, optional LAN bind explicitly configured. Every `/v1/*` request requires `Authorization: Bearer <API_TOKEN>` (ephemeral token printed at startup if unset). `/health` is unauthenticated. Errors use `{ code, message, retryable, requestId }`. Rate limits and payload bounds are enforced; `SYNC_ENABLED=false` keeps sync endpoints disabled.
- **Sync protocol:** outbox batches go to `POST /v1/sync/batch` with per-item idempotency keys and revision; server keeps append-only `sync_changes` for `GET /v1/sync/changes?cursor=`. Duplicate retries are acknowledged idempotently. If the client revision is not newer than the server revision and the payload differs, both are retained and a conflict is reported; server state remains until resolved in the UI. Non-retryable errors mark outbox items failed; retryable errors leave them queued.
- **Media upload:** `PUT /v1/media/:id` uses multipart fields `setId`, `mime`, `byteSize`, `durationMs`, `sha256` plus file `file`; server recomputes size/hash and checks ISO-BMFF `ftyp` bytes before storing under `<mediaDir>/<id>.bin`. `GET` returns metadata/bytes; `DELETE` removes. Upload is only offered after separate explicit video-upload consent and sync enablement, and status is shown; local and remote deletion are reported distinctly.
- **Coach:** local deterministic answers are default. Optional LLM (`COACH_PROVIDER=llm` + key) is only used when the user gave AI consent, sync is enabled, and a backend client exists; failures fall back locally with an explicit limitation prefix. Requests contain minimized confirmed set context, never raw video/landmarks/audio. Requests are only offered during rest/review, never mid-set, and AI output never changes state.

## Consequences

- Core offline behavior does not depend on the backend; enabling sync is a user decision with visible status.
- Conflict resolution is intentionally simple (retain both, user resolves) rather than last-writer-wins silently.
- Backend auth is a single local pairing token, not multi-user production auth; TLS/accounts/retention policy are out of scope for the prototype and must be addressed before any real deployment.
