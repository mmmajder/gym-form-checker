# Demo Checklist (PRD §13.3)

Use this on physical iOS and Android development builds. **Nothing in this checklist has been executed on a device in this environment**; it is the required script for the next verification pass. Record actual results in `docs/validation.md`.

## Preconditions

- [ ] `pnpm install`, `pnpm setup:models`, `pnpm verify:models` succeed.
- [ ] Optional backend running locally: `pnpm dev:api` with `.env` (loopback by default; set `HOST=0.0.0.0` + `SYNC_ENABLED=true` and a stable `API_TOKEN` only for LAN sync).
- [ ] Development build installed on each physical device (not Expo Go).
- [ ] Camera/microphone permissions can be granted and denied for testing.
- [ ] Unloaded or comfortable demonstration loads only; no failure/unsafe technique demonstration.
- [ ] Use clearly labeled test scenarios for hold/reduce/next-session proposals rather than training to failure.

## Live flow (repeat for iPhone and Android)

- [ ] Launch offline (no backend configured, airplane mode optional) with no cloud credentials. App opens without crash or network requirement.
- [ ] Onboarding shows plain-language consent; continue to Train. Four tabs visible: Train, Analyze, History, Settings.
- [ ] Deny camera permission: explanation shown, settings hint, manual logging/upload remain available, no repeated coercive prompt or crash.
- [ ] Choose each lift (Back Squat, Flat Bench Press, Conventional Deadlift). Side-view framing guidance and calibration tracking/readiness UI appear.
- [ ] Show invalid view/camera movement handling: analysis suspends/limits, no unsupported metrics or cues while tracking is not good.
- [ ] For one lift use **manual mode**: arm and start by touch; verify one state change, start confirmation cue, and that setup motion does not count as a rep.
- [ ] For another lift use **automatic start**: verify idle/walkout does not start a set; first valid movement activates the set; first full rep counts once.
- [ ] Complete a genuine set for each lift: squat and bench count on return; deadlift counts at stable top and does not double count the return.
- [ ] Intentionally reproduce a limited-tracking moment with safe non-lifting setup motion (hand/wand occlusion, step out of frame). Verify counting pauses, a tracking cue plays, and reacquisition does not duplicate the rep.
- [ ] Mute audio during a set and verify cues stop and mute state is visible (not color alone).
- [ ] Press End Set (and/or let the inactivity proposal appear); verify proposal can be dismissed/continued or ended; interrupted state is recorded on interruption.
- [ ] Review reps: correct one rep count with touch and, if available, voice; confirm RPE/RIR or mark skipped/unsure; confirm loads in kg/lb (exact `0.45359237`).
- [ ] Verify automatic detected count and user-confirmed count remain separate; partial reps are shown as partial.
- [ ] Rest timer starts after completion; accepts/edits/skips proposal; pain reported or uncertainty blocks load increase; no timer-based auto-start.

## Voice

- [ ] Hear on-device TTS cue for start, rep count, partial/target, tracking, set end proposal, rest done, mute as applicable.
- [ ] Verify cue timing/cooldowns and that stale cues do not play after phase change.
- [ ] Test bounded commands in rest/review (confirm/correct reps, effort, load, mute, end set where allowed) with explicit confirmation for consequential actions.
- [ ] Test unsupported/ambiguous command -> clarification, no state corruption.
- [ ] If device speech unavailable, verify typed/manual fallback still completes the flow.
- [ ] If external STT is configured and consented: stop cues during push-to-talk, record short clip, transcribe, delete temp clip. If not configured, verify clear unavailability message.

## Video import

- [ ] On Analyze tab, pick a real clip for each lift, set trim window, run import. Progress and cancel work; unsupported codec gives a clear error.
- [ ] Inspect per-rep timeline, coverage/limit states, and corrected counts; results use the same engine/version as live path.
- [ ] Optional: retain clip privately, verify playback and observation alignment; delete clip separately from unrelated sets.
- [ ] Import with no backend configured/airplane mode to prove no cloud dependence.

## Restart, history, export, delete

- [ ] Relaunch app mid-workout/after interruption: unfinished workout, retained history, and any retained private video are recoverable.
- [ ] History list and workout/set detail show confirmed sets and provenance versions.
- [ ] Export CSV and JSON: confirmed data only, separate detected/confirmed fields, provenance, no token/local paths; share sheet works.
- [ ] Delete a set with a retained video: private video and set records removed; unrelated sets remain; any remote-delete status is accurate.

## Coach

- [ ] In rest/review ask the local coach about counts/observations/focus. Answer references only real confirmed set facts and shows the offline limitation notice. Ask a pain question and verify stop/professional advice with no load increase.
- [ ] Verify coach is unavailable while a set is active.
- [ ] Optional: enable LLM provider on backend with user AI consent + sync; ask a question; then stop network/backend and verify fallback to local answer with explicit limitation prefix. Verify AI response cannot change app state.
- [ ] If voice API is unconfigured, verify TTS/STT endpoint returns clear not-configured behavior (UI does not hang).

## Sync and privacy

- [ ] With sync disabled, monitor/list server: no metadata or media traffic when disabled.
- [ ] Configure LAN backend URL + pairing token in Settings; pair and sync metadata; inspect server DB/state.
- [ ] Retry same sync batch / repeat flush: no duplicates (idempotency).
- [ ] Simulate a server revision conflict: both versions retained, conflict shown, remote state unchanged until resolution.
- [ ] Give separate video-upload consent and upload a sample video; verify status. Revoke/refuse consent and verify upload is not offered/sent.
- [ ] Delete uploaded media; verify server and local status accurately reflect remote deletion; test backend unreachable -> retry/failed state clearly shown, no false success.
- [ ] Verify final delete-all/export behavior and that no secrets or user files are committed to git.

## Closeout

- [ ] List tested platforms/devices/OS versions, measured metrics, known failures, and unverified items. Do not claim accuracy or cross-platform completion without evidence.
