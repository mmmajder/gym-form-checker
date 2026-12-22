# AI Strength Coach — Product & Technical Requirements Document

**Version:** 1.0 · **Status:** Implementation brief for OpenCode · **Target:** functional cross-platform prototype · **Language:** English

## 0. Instructions for OpenCode

Build a working application from an empty repository, not a UI-only mockup. Treat this document as the source of truth. The product must run on physical iOS and Android devices, perform actual camera-based pose estimation for all three supported lifts, analyze video files locally, and demonstrate the complete training loop without a paid API or cloud deployment. Use real native integrations, deterministic analysis, and persistent local data. A simulated pose provider is permitted only in explicitly labeled development/test mode; never silently substitute synthetic results for real inference.

Implement in the milestones in §15. Before coding, inspect the environment, initialize a Git repository if needed, verify currently supported SDK combinations against official documentation, create `docs/implementation-plan.md`, and record decisions in `docs/adr/`. Pin compatible dependencies and model assets; do not use floating `latest` versions. Make the smallest working vertical slice first and commit after each milestone. Do not build a web app instead of a mobile app. Do not spend time on billing, authentication, deployment, or elaborate visual polish before the real camera spike succeeds. If the environment cannot build or run a platform, report the exact blocker and provide reproducible build instructions; do not mark that platform verified. Keep the README, automated tests, and physical-device verification checklist up to date.

## 1. Product vision and scope

An English-language mobile strength-training companion that observes a lifter through a stationary smartphone camera, detects repetitions, provides short audio feedback while a set is underway, and explains what was observed during rest. It combines on-device computer vision, a transparent rule-based movement engine and optional conversational AI. It supports beginner and intermediate adult lifters who want repeatable feedback without needing to hold their phone during a set.

**Core value:** set the phone down, enter weight and target reps, lift, hear useful feedback, review evidence, record effort, and decide on the next set. Existing videos can be analyzed using the same engine.

**Non-goal:** medical, injury-risk, clinical, competitive judging or personal-trainer certification product. A single RGB camera cannot establish safe technique, spinal loading, accurate three-dimensional joint mechanics, exact bar trajectory, muscle activation or injury risk. This product is an assistive observation tool, not a spotter and not a substitute for coaching. Do not claim that a set is safe, injury-free, medically appropriate or technically perfect.

### 1.1 User decisions (mandatory)

| Area | Requirement |
|---|---|
| Audience | Beginner and intermediate adult lifters |
| Platforms | iOS and Android in the first prototype |
| Camera | Fixed phone position, guided calibration |
| Inputs | Live camera and imported existing video |
| Set activation | Both manual and automatic motion-based start; voice command is an additional manual option |
| Load entry | Manual and voice; user confirms recognition |
| Programming | Next-set and next-session progression suggestions, not full training plans |
| Effort | User-reported RPE or RIR via touch or voice |
| Coaching | Brief instructions during sets; two-way conversation during rest |
| Audio | Bundled/pre-generated cues plus dynamic speech |
| Video storage | Local by default, optional explicit cloud sync |
| Exercises | Barbell back squat, flat barbell bench press, conventional barbell deadlift |
| Language | English (UI, cues, speech commands, AI) |
| Infrastructure | Device-local database, local development backend, optional external AI API |
| Design | Premium athletic + technical |
| First prototype | Actual functioning analysis for all three exercises |

### 1.2 Explicitly out of scope

Account signup, subscriptions, public profiles, social feed, wearable integration, multi-camera triangulation, automatic weight/plate detection, full workout program generation, automatic 1RM testing, AR headset, background camera, unrestricted continuous microphone listening, form ratings from an LLM looking at raw video, automatic lift recognition, production cloud infrastructure, custom ML training and clinical assessments. No third-party analytics, advertising or default uploads. Do not add other exercise variations until the three specified lifts work.

### 1.3 Primary user stories

- As a lifter, I can set up my phone once per exercise and understand whether the view is usable before starting.
- I can start manually or let a previously armed session detect movement, without interacting with the phone while holding a barbell.
- I can see and hear rep counts and limited, evidence-based coaching without relying on an internet connection.
- I can import a single-set video, trim the relevant segment and review the same metrics and timestamped observations.
- I can record actual reps, load and perceived effort, correct any miscount, and see why the next set was suggested.
- I can ask a question during rest and get a concise answer grounded in recorded observations; without AI credentials I still get useful local feedback.
- I can export or delete my workout data and videos, and control whether any data leaves my device.

## 2. Product experience

### 2.1 Main navigation

Four tabs: **Train**, **Analyze**, **History**, **Settings**. Train and Analyze open full-screen task flows. During recording, hide bottom navigation and prevent accidental exits with a confirmation. Preserve accessibility labels, text scaling, contrast, haptics settings and touch targets. No decorative dashboards or empty KPIs.

| Screen | Required behavior |
|---|---|
| First launch | Adult-use acknowledgment, short safety note, units kg/lb (default kg), explanation of camera/microphone permissions, local-first privacy; request permissions only when needed |
| Train | Resume unfinished workout, choose exercise, show most recent confirmed set, start new workout or add an exercise |
| Exercise setup | Load (total bar + plates), target reps, warm-up/work set, manual/auto start, recording toggle, voice toggle; edit values with touch or voice; confirm ambiguous input |
| Camera calibration | Animated or illustrated correct framing, full body/bench/rack visibility requirements, live skeleton and tracking indicator, choose near side, checklist and readiness state |
| Armed / live | Camera preview, clearly visible state, actual rep count vs target, quality indicator, mute, manual start/end, prominent recording indicator if saving; no dense analysis during set |
| Set review | Estimated vs confirmed reps, coverage, per-rep durations, observations with timestamps, video playback/skeleton toggle and selectable rep timeline, correction controls, RPE/RIR and discomfort prompt |
| Rest | Configurable timer, previous set summary, editable next-set proposal and explanation, coach conversation (push to talk, typed fallback, stop speech), next set/finish workout |
| Analyze | Media picker, trim in/out, choose lift, load optional, select view and side, scan calibration, processing progress and cancel, review results; explicitly add to workout or save as standalone analysis |
| History | Session/exercise lists, details, confirmed metrics, loads, effort, observed trends, available videos; distinguish imported vs live and automatic vs corrected values |
| Settings | Units, voice and start preferences, rest timer, video retention, available storage, sync controls, optional AI, export/delete data, model/rules version and diagnostic mode |

### 2.2 End-to-end live flow

1. Start a workout, choose lift, enter total load and rep target; seed from prior confirmed work set if available, never assume an unseen bar weight. Permit body-only practice as a clearly labeled zero-load trial.
2. Put phone on tripod/secure support clear of equipment and people. Use rear camera by default; landscape preferred (portrait supported if all landmarks fit), normal lens, no digital zoom. Calibrate without loaded movement. Show a test movement instruction only at an unloaded or otherwise user-chosen manageable load. For bench/squat remind user of appropriately set rack safeties or a spotter. Do not require moving equipment based on camera output.
3. Show `Ready` only when view, visibility, stillness and user selection satisfy §4. User arms the set. Manual start is touch or a supported confirmed voice command, with optional 3-second countdown. Auto mode waits for first eligible movement; it never starts just because someone crosses the frame. Keep a short timestamped pose pre-roll in RAM so the first rep is captured. Do not record around bystanders before explicit arming.
4. Track movement, show rep number and updated tracking status; issue sparse cues based on verified events. Continue after target reps until user ends the set; target reached is a notification, not automatic load instruction.
5. User ends set by touch or voice when safely at rest. Optional auto-end proposes ending only after stable finish and prolonged inactivity (initially 10 seconds); a pause during a rep does not finish the set. If phone cannot listen during capture, always provide explicit touch end and auto-end proposal. User confirms or corrects actual reps and can discard an incomplete attempt. Do not advise reaching for the phone while holding equipment.
6. Review results; ask for RPE **or** RIR, optional discomfort/pain yes/no and notes. User may skip or mark estimates inaccurate. Start rest timer at end of set. Offer next set only after recording actual reps and load; if effort missing, use conservative fallback.
7. Show proposed next load, target reps and reason. User accepts, edits or dismisses. Any adjustment requires explicit confirmation. Re-use calibration only if phone/view unchanged; revalidate before each set.
8. Finish workout, persist results, and show summary. Data remains available offline after restart.

### 2.3 Imported video flow

User chooses a local video via OS picker (no broad gallery permission), selects supported lift and the near side/view, and trims to one set. Prototype input limits: up to 120 seconds of trimmed footage, 200 MB source file, H.264 MP4/MOV as certified baseline; additional codecs only if platform decoder passes tests. Explain failure on unsupported format; do not upload for analysis. Copy to app-private storage only after consent; if not retaining video, use a temporary file and delete it after analysis. Use actual presentation timestamps, rotation and aspect ratio. Sample at 15 Hz initially; process sequentially with progress and cancellation. Ask user to confirm calibration and framing using a few representative frames; bad quality produces limited/unavailable metrics, not a fabricated report. For historical video, never ask for a movement re-take as a prerequisite to viewing existing data. No live speech cues in import mode; show observations with video timestamps. No automatic progression for imported videos unless explicitly associated with a current/previous workout and confirmed load, reps and effort.

### 2.4 Visual system

Original sporty interface, dark graphite background, electric lime accent for primary actions/readiness, neutral white text, restrained amber for uncertainty, red reserved for explicit stop/pain or blocking errors. Use typography with large tabular numeric rep counter, minimal controls during sets, subtle technical overlays for skeleton and joint markers. Use neutral illustration/photo examples for camera setup, never copy an existing fitness app. Color is not the only status indicator. Light mode is optional; consistent dark mode is P0. Design tokens, reusable buttons, permission/error panels and chart components. Show uncertainty explicitly (e.g. “Tracking limited — elbow obscured”), not as a false precision percentage.

## 3. Technical architecture

### 3.1 Proposed stack (implementation choices)

| Layer | Technology / responsibility |
|---|---|
| Mobile | React Native + TypeScript, Expo development builds with custom native code (NOT Expo Go), Expo Router or React Navigation (choose one; default Expo Router) |
| Camera | React Native VisionCamera with compatible native frame processor integration using Swift/Kotlin; verify installed major's API first; use native capture APIs as fallback if spike fails |
| Pose | Google MediaPipe Tasks Pose Landmarker Lite (`.task`) bundled on both devices; benchmark Full later; 33 landmarks, normalized and estimated world coordinates, visibility/presence where supported |
| Native video decoding | AVFoundation (iOS), Android MediaExtractor/MediaCodec or compatible frame extraction with presentation timestamps; share Pose Landmarker adapter |
| Rendering | Native camera preview + lightweight overlay; Skia or SVG overlay with correct transforms; throttle UI output |
| Analysis | Pure TypeScript domain engine; consumes compact landmark samples, no pixel buffers or network calls; Zustand (ephemeral UI state only), runtime schemas Zod |
| Storage | Expo SQLite with migrations, foreign keys, WAL where supported; app-private file storage; secure storage for secrets/preferences requiring it |
| Audio | Native iOS Speech/AVAudioSession and Android SpeechRecognizer/TTS, bundled audio player; speech capability checks; optional server TTS/STT adapters |
| Local backend | Node.js LTS + TypeScript + Fastify, SQLite via compatible driver, local private media directory. Optional for core analysis; centralize AI credentials and mock/real sync in it |
| Testing | Vitest/Jest for domain and API, React Native Testing Library; native unit tests, on-device smoke checklist, optional Maestro for UI flows |
| Tooling | pnpm workspace (choose single lockfile), TypeScript strict, ESLint, Prettier, CI for lint/types/tests; document supported native build tools |

Default development target: iOS 16+ and Android API 31+ (Android 12), subject to actual dependency minimums verified in spike. Increase only when required and document. Physical iOS testing needs a Mac, Xcode and signing; Android needs Android SDK and a device or emulator. A simulator is sufficient for import/test mode but not proof of live camera performance. Pin Node, package manager, Expo/RN, VisionCamera, MediaPipe SDKs and model variant/checksum in repository. Keep native source in a local module/config plugin or tracked native projects; do not rely on untracked edits wiped by generation. Verify license and redistribution terms of model and audio assets; document attribution.

### 3.2 Data flow and responsibilities

```mermaid
flowchart LR
  C[Camera frames] --> N[Native Pose adapter]
  V[Local video decoder] --> N
  N --> P[Timestamped pose samples]
  P --> Q[Quality and calibration gate]
  Q --> E[Shared deterministic motion engine]
  E --> U[Rep counter and overlay]
  E --> A[Local cue scheduler and audio]
  E --> R[Set review and progression]
  R --> D[(Device SQLite + private files)]
  D -->|Explicit opt-in| S[Local backend sync adapter]
  R -->|Structured facts only, opt-in| B[Local backend coach API]
  B --> L[Optional LLM or voice provider]
  B --> R
```

On-device is the authority for tracking, counting, cue eligibility, progression and history. The backend is **not** in the live inference loop. No continuously streamed video, frames, skeletons or audio to an external API. Keep raw image buffers native; bridge only compact results. A single native adapter API should isolate camera-library/version specifics. A server/LLM outage must not block live analysis, review, local voice cues or workout completion.

### 3.3 Repository layout

```text
ai-strength-coach/
  apps/mobile/            # navigation, UI, SQLite, capture/playback, native modules
  apps/api/               # Fastify, provider adapters, local sync store
  packages/domain/        # types, FSM, geometry, per-exercise rules, progression
  packages/contracts/     # Zod schemas, event and API DTOs
  packages/test-fixtures/ # synthetic pose JSON and consented labeled video manifest
  assets/                 # approved model provenance, bundled voice cue manifest
  docs/                   # architecture, ADRs, testing, limitations, setup
  scripts/                # setup, model verification, fixture generation
  .env.example
  pnpm-workspace.yaml
  README.md
```

Keep UI independent of motion rules. Domain code must import neither React Native nor native SDKs. Dependency injection interfaces: `PoseProvider`, `CaptureProvider`, `VideoPoseProvider`, `SpeechInput`, `SpeechOutput`, `CuePlayer`, `WorkoutRepository`, `CoachProvider`, `SyncProvider`, `Clock`. Production pose provider cannot select mock without an explicit debug feature flag. Bundle test fixtures only in development builds. Provide setup scripts and sample local config.

## 4. Camera calibration, pose inference and quality

### 4.1 Calibration

Use a stationary side view (approximately 90° to the lifter's main movement plane, slight off-axis only if necessary for visibility); no frontal judging in P0. Calibration is a guided alignment check, **not** a mathematical 3D camera calibration. User selects camera near side (left/right); show reference silhouette appropriate to lift, example distance and adjustable framing rather than a fixed distance for all phones/bodies. Confirm phone is level, stable, view unmirrored in analysis, athlete alone in capture region and critical joints in frame. Show bench/rack positioning requirements specific to exercise; never instruct user to compromise safe placement to satisfy the camera. Handle a spotter as appropriate for safety; when the spotter occludes the lifter, suppress affected metrics rather than requesting they move away during a lift.

Start with rear camera at approximately hip height for squat/deadlift, approximately bench height for bench, then adjust framing. Avoid ultrawide lens, backlight and severe perspective. Squat/deadlift: shoulder, hip, knee, ankle and feet visible from start to finish; bench: near shoulder, elbow and wrist visible at both ends, torso/hip if visible, bench surface and bar/rack region in frame. Bar visibility is a framing aid, not proof of bar detection. Record side, orientation, ROI, reference torso length, baseline angles and standing/lying anchor pose from a stable window. Save calibration and invalidate when exercise, orientation, lens, camera placement, side or major scale/framing changes; detect drift using optional device motion and reference ROI; otherwise require re-validation. For imports, use user confirmation and representative frames, not impossible automatic angle certification.

Readiness defaults (tunable, unvalidated): require 1.0 s stable critical landmarks; confidence visibility >=0.65 and presence >=0.65 when supplied; critical landmarks inside frame margin of 3%; stable ROI and selected subject; torso length sufficient for useful scale (initially 12% of short image dimension). A metric with missing landmarks is unavailable independently of rep counting. Do not infer visibility where SDK omits a confidence field: record null and rely on available signals + quality checks. Manual logging is always available if calibration fails; do not label manually logged sets as AI-analyzed.

### 4.2 Native inference pipeline

- Live: preview at device-supported 30 fps target, 720p initially. Inference target 15 samples/s using MediaPipe LIVE_STREAM mode, monotonic capture timestamps, at most one inference in flight; if busy drop older frames, not newer ones indiscriminately. Adapter must release buffers on every path and avoid sending image pixels to JS. Process accepted callbacks in increasing capture order; discard stale or duplicate results. Use capture timestamp rather than callback time for motion calculations; measure latency separately. Do not mix timestamp clock domains.
- File: sequential VIDEO mode inference over decoded frames at 15 Hz with monotonic presentation-time offsets from trim start; no wall-clock cue scheduling. If timestamps collide, deduplicate. Decode bounded windows; do not load whole video into RAM. Reset MediaPipe state on each source/trim discontinuity, exercise or session change. Preserve original media time offset for playback.
- Use same model asset, geometry, per-exercise rule version and quality engine for both modes. Model outputs estimated 3D coordinates can be retained optionally for experimentation, but P0 judgments use aspect-corrected image-plane geometry; do not interpret world coordinates as measured distances or validated 3D mechanics.
- Allow up to two poses in candidate selection if performance permits; lock target to initially selected ROI and use near-side joint continuity and torso center/scale. Never switch athlete automatically. If ambiguity/occlusion, suspend analysis and require reacquisition; if configured to single pose, explicitly mark multi-person detection unavailable and use strong continuity checks. Tracking a nearby person is worse than missing a rep.
- Render coordinate transforms for source rotation, crop, aspect fit/fill and front-camera mirroring without altering anatomical left/right labels. Normalize `x,y` to upright canonical image plane; use pixel aspect ratios for angles. Test with synthetic portrait/landscape and mirrored images.
- Use a 120 ms time-based EMA or One Euro filter on valid landmarks, initialized per trajectory; preserve phase boundaries and raw samples for diagnostics only when opted in. Do not smooth across tracking gaps. Rep timing should use sample times, not frame counters.

### 4.3 Sampling contract and observability

```ts
type Exercise = 'BACK_SQUAT' | 'FLAT_BENCH' | 'CONVENTIONAL_DEADLIFT';
type Landmark = { id: number; x: number; y: number; z?: number;
  visibility?: number; presence?: number };
type PoseSample = {
  sampleId: number; sourceTimeMs: number; source: 'LIVE' | 'FILE';
  receivedAtMonotonicMs?: number; frameWidth: number; frameHeight: number;
  subjectId: string | null; landmarks: Landmark[]; modelVersion: string;
};
type Quality = { state: 'GOOD' | 'LIMITED' | 'LOST';
  reasons: string[]; validMetricIds: string[]; subjectId: string | null };
```

Adapter emits a sample even when no valid subject is present (empty landmarks); watchdog also detects missing samples. Start limited after 300 ms of missing/invalid critical samples; lost after 750 ms; reset pending rep on gap >750 ms, ambiguity or invalid phase continuity. Never count through a gap. Reacquire 1 s stable same subject; start again from certified anchor. Preserve completed reps and mark uncertain partial movement separately. For limited tracking, mute form feedback and explain the limitation; never invent a missing phase. For each metric track valid observed duration divided by relevant segment duration; do not treat sample count alone as coverage if frames are irregular. Report missing data as `null`/Unavailable, not zero. Any rep intersecting a visibility gap may be flagged for user review. Track performance in local debug mode: inference time, end-to-end latency, FPS, frame drops, thermal/errors, no pictures or transcript logs by default.

## 5. Shared motion engine and exercise rules

### 5.1 State machines

Session states: `IDLE -> CALIBRATING -> READY -> ARMED -> ACTIVE -> END_PENDING -> REVIEW -> REST -> READY` or `COMPLETE`. `CANCELLED`, `INTERRUPTED`, `ERROR` explicitly supported. File processing states: `PICKED -> TRIMMED -> VALIDATING -> ANALYZING -> REVIEW` or `CANCELLED/ERROR`. Separate tracking quality from phase state so a temporary pose loss never restarts the workout. On background, permission revocation, camera interruption or thermal shutdown, release resources, preserve completed events, mark interrupted, require explicit user resume; never launch recording from background.

Rep cycle requires exercise-specific anchor, motion departure, opposite phase, return to anchor and dwell. Start with threshold hysteresis and 100–200 ms stable holds; debounce duplicate rep events using distinct cycle ID and minimum duration (initially 400 ms); do not use rigid upper rep duration; slow repetitions and pauses must remain possible. Require excursion beyond a minimum, then direction reversal and return; rack/unrack and walkout are excluded by manual ready pose and selected phases. Manual start starts a set, not a rep. Auto start only after calibration, explicit user arm, stable start anchor and first valid motion; process pre-roll ~1.5 s of pose samples, not unconsented video. A partial rep is a completed movement attempt not meeting the return/phase criteria, displayed separately for correction. The app may miscount and must let user record true reps.

### 5.2 Geometry and provisional thresholds

Angle `ABC = acos(clamp(dot(A-B,C-B)/(|A-B|*|C-B|),-1,1))*180/pi` on aspect-corrected 2D points. Reject degenerate vectors. Define vertical as upright image up with level phone, normalize vertical displacement by calibrated torso length (near shoulder-hip distance). Use timestamps for speed proxies. Baseline thresholds below are **engineering starting values for testing**, not scientifically validated coaching standards, physiological bounds or safety limits. Store in versioned JSON with adjustable tolerances; do not imply users should attain an exact angle. Use per-user baseline start pose and hysteresis; if it does not satisfy reasonable tracking conditions, ask for framing/ready-pose confirmation or manual logging rather than instructing forced movement. Never auto-tune rules by silently lowering thresholds whenever a rep fails.

| Lift | Required landmarks for counting | Initial anchor and motion evidence | Return / completion |
|---|---|---|---|
| Squat | near hip, knee, ankle (shoulder for normalization) | stable standing baseline knee angle ~150°+; departure knee flexion >=20° from baseline plus hip descent >=0.12 torso lengths; bottom reversal confirmed after excursion >=35° or 0.20 torso lengths (require valid knee + hip trends) | rising knee extension toward baseline (within 15°) and hip near baseline (within 0.12 torso lengths), then 150 ms dwell |
| Bench | near shoulder, elbow, wrist; torso-scale calibration or fixed manual ROI | stable top position with elbow angle ~145°+; descent decreases elbow angle >=20° and wrist moves toward torso vertically; bottom reversal after >=35° elbow excursion with valid wrist trend | elbow returns within 15° of top baseline and wrist near top within 0.12 torso lengths, 150 ms dwell; don't require exact anatomical lockout or chest contact |
| Deadlift | near shoulder, hip, knee, ankle | stable user-confirmed setup at floor (hinged posture, shoulder-hip and hip-knee change tracked, individual starting angle); departure hip/shoulder rise >=0.10 torso lengths with hip extension trend; top estimated using shoulder/hip rise >=0.25 torso lengths and hips/knees approaching standing baseline (within 20° if recorded) | count one on confirmed stable top after valid ascent; do NOT count lowering as a second rep. Require controlled observed return to setup before another count, or user confirmation. If video ends at top, counted rep is retained; reset after return. |

For squat and bench, detect attempt cycles using excursion and return rather than requiring a “correct” bottom depth; a shallow attempt can still be counted if full cycle is detected and may be described as reduced observed range. Thresholds must be validated for lifter proportions and camera positions. For deadlift, record standing baseline during calibration if practical (unloaded) then setup anchor; do not infer floor contact or bar clearance from hips. A rack pull or Romanian deadlift is outside scope. Use separate phases `ANCHOR -> ECCENTRIC -> TURN -> CONCENTRIC -> ANCHOR` for squat/bench and `FLOOR_SETUP -> ASCENT -> TOP -> RETURN -> FLOOR_SETUP` for deadlift. Deadlift top is counted before return; missing return makes return duration unavailable, not a lost completed rep.

### 5.3 Exercise signals and allowed feedback

| Exercise | P0 observations (only if evidence available) | Not supported / prohibited claims |
|---|---|---|
| Back squat | rep count, descent/ascent time, pause duration, observed hip/knee excursion; side-view depth proxy from relative hip/knee height at bottom (e.g. hip landmark remained visibly above knee landmark, margin >=0.08 torso lengths), torso inclination change relative to own earlier reps, left/right not compared | competition depth certification; knee valgus from side view; spine flexion, brace strength, pressure/center of mass, injury predictions |
| Flat bench | count, lower/press duration, pause, elbow excursion and near-side wrist/shoulder motion consistency, variation in observed bottom position between reps | chest touch, grip width, elbow flare from side view, arch quality, bar path without a bar detector, scapular position, spotter intervention detection |
| Conventional deadlift | count at standing-like position, setup/ascent/return times if captured, observed hip vs shoulder rise timing, range proxy, torso inclination change relative to own prior reps | lumbar rounding/neutral spine from shoulder-hip line, floor contact, exact bar speed/path, grip status, force, dangerous loading |

Initial observation rules (tunable and off if their coverage is <80% or view unsuitable):

- `SQUAT_RANGE_VARIATION` / `BENCH_RANGE_VARIATION`: excursion reduced by at least 20% vs median of >=3 prior valid reps in the same set; first reps report measured range only. Cue: “That rep looked shorter.”
- `SQUAT_DEPTH_PROXY`: at bottom, near hip landmark noticeably above near knee landmark in valid sagittal view with sufficient margin, during a >=150 ms window or robust median window. Review only by default; never command a lifter to go deeper. Explain hip landmark is not hip crease.
- `TEMPO_CHANGE`: ascent duration >=1.35× median of >=3 valid earlier reps; describe slowing, do not infer fatigue/RIR or require faster movement. Cue: “That rep was slower.”
- `DEADLIFT_HIP_LEADS`: relative normalized hip rise exceeds shoulder rise by >=0.15 torso lengths early in ascent for >=200 ms compared with setup, reliable torso landmarks. Review only by default; describe difference, not a dangerous back position. Disable if calibration or baseline is invalid.
- `TORSO_VARIATION`: phase-aligned torso inclination differs >=15° from median of >=3 comparable reps; review only. No universal torso angle target.
- Only one actionable observation per rep; prioritize observations with high coverage, repeated evidence and practical value; suppress conflicting or duplicate cues. Timing/angles/thresholds are approximate and shown rounded (e.g. 0.1 s / nearest 5°), not false precision. Results distinguish observed fact, possible interpretation, and suggested follow-up. No overall safety/form score in P0. Show review states: “Observed”, “Limited view”, “Not assessed”.

### 5.4 Rep event model

```ts
type RepEvent = {
  id: string; setId: string; index: number; exercise: Exercise;
  startMs: number; turnMs?: number; completionMs: number; endMs?: number;
  phaseDurationsMs: Record<string, number | null>;
  metrics: Record<string, number | null>;
  coverage: Record<string, number>; partial: boolean; reviewRequired: boolean;
  ruleVersion: string; modelVersion: string;
};
type Observation = {
  id: string; setId: string; repId?: string; code: string;
  startMs: number; endMs: number; metricIds: string[];
  evidence: Record<string, number | string>; coverage: number;
  state: 'OBSERVED' | 'LIMITED' | 'NOT_ASSESSED';
  allowedLiveCueId?: string; explanation: string;
};
```

Engine emits idempotent events (`SET_STARTED`, `REP_COMPLETED`, `REP_PARTIAL`, `TRACKING_CHANGED`, `OBSERVATION_CREATED`, `SET_END_PROPOSED`). Count only unique completed rep IDs. Keep raw automatic count and corrected user count separate. Do not alter rep-level evidence when actual count is edited; mark disagreement and use confirmed count for history/progression. If tracking incomplete, never assert missing reps did not happen. History metrics derived only from valid observations, with denominators and missingness visible.

## 6. Voice and coaching

### 6.1 Audio architecture

Use a two-tier audio system. Tier 1 bundled, pre-generated English audio files for frequently used phrases, rep milestones and tracking status; create original/appropriately licensed clips offline during development, with manifest mapping cue ID to asset and text. If an asset is unavailable, use local TTS. Tier 2 device TTS for dynamic values and rest conversation; optional external TTS through backend only after explicit opt-in. Audio must support headphones/Bluetooth using OS routing and provide visual equivalents; route changes, calls and permission interruptions must not corrupt set state. Respect mute; no silent playback of a remote voice as an offline default. Optional haptic at set events can be disabled.

Use a single serialized playback queue with priorities: explicit user stop/mute > tracking state change > count/milestone > coaching > rest response. Set cue max ~2 seconds, at most one form cue per rep and one every 8 seconds, deduplicate identical cues for 20 seconds. Drop queued cues after 1.5 s or if their phase/set is no longer relevant, and do not replay an old cue during a different rep. Suppress voice on uncertain tracking except one brief status notification. Speak neutral observations during active sets, preferentially at stable phase transitions or after a completed rep; avoid mid-lift posture correction, urgent commands based on AI alone, forceful tempo or depth instructions, or talking over a user trying to complete a challenging lift. Rest mode is for detailed suggestions. The app cannot automatically identify a failed lift, injury or emergency; never present it as a safety monitor.

### 6.2 Voice input

Default to explicit microphone activation: push-to-talk during setup/review/rest, plus optional short, bounded listening window while armed or immediately after the target (user opts in before set). Live hands-free command support is best effort; do not require it to operate safely. Automatic motion activation remains fully offline without speech. Use native capability checks: on-device recognition may not exist for device/locale; prefer it; if unavailable, default to touch and optionally offer explicitly authorized online speech. Audio recording of exercise video is OFF by default and omitted from P0 capture to avoid microphone conflict and unnecessary recording of bystanders. Half-duplex speech: stop/duck playback before listening; do not transcribe own cues; restore audio session after interruption. Never keep an unbounded mic open in background. Display listening state, recognized text, and an obvious stop button. Do not retain audio or interim transcript unless explicitly needed for a submitted coach turn; discard by default.

Supported grammar (deterministic, no LLM required):

| Context | Example | Behavior |
|---|---|---|
| Setup | “Set weight to sixty kilograms”, “One hundred and thirty-five pounds” | Parse number/units; show candidate total load and confirm; if unit absent use configured display unit with visible confirmation |
| Setup | “Target six reps” | Validate integer 1–30, confirm |
| Armed | “Start set” | Trigger manual start only when ready/armed and command confidence adequate; provide short start notification |
| Active, stable anchor | “End set”, “Stop set” | End/propose review; never imply the user should abruptly stop movement or drop a bar |
| Review | “RPE eight”, “Two reps in reserve”, “I did five reps” | Parse and confirm in context; do not overwrite weights; allow correction |
| Any supported context | “Mute coach” | Mute without modifying workout |
| Rest | Open questions | Create optional coach request from confirmed context; no unsolicited changes |

Parse English number words, decimals (“sixty-two point five”), kg/kilos/lbs/pounds, and separate intent by context. Reject ambiguity, negative weights, malformed input, inconsistent units, unsupported context and recognition echo. Define reasonable input validation range 0–500 kg for logging (not recommended load), reps 0–30 for actual and 1–30 for target; allow decimal load, effort scale below. A recognized number never directly changes the load without confirmation. Voice input must remain optional; local touch flow has complete feature parity. Text fallback included. Verify microphone/headphone coexistence and voice limitations on each real platform; if hands-free speech is unavailable, show precise status, retain auto start and manual options.

### 6.3 Conversational coach (rest only)

Local default: deterministic coach answers common questions (“What did you observe?”, “Why did you suggest this load?”, “How many reps?”, “What should I focus on next time?”) from the set summary; provide explicit “Offline coach” state. Optional AI provider: Fastify backend calls configured LLM using server-side key. Send only minimized structured context: selected exercise, user-confirmed load/reps/RPE/RIR, goal/target, observations/coverage, recent relevant work sets, deterministic progression decision and current question. Do not send raw video, frames, raw landmarks, face data, microphone audio or full workout history by default. Explain what is sent, provider dependency and opt-out. Optional external speech processing requires separate audio consent.

Coach system instruction: explain evidence and limitations, do not invent findings, use provided facts, no injury diagnosis, no medical advice, no claim of safe form, no maximal/failure encouragement, no action while user is lifting, no unsupported exercise, do not change user data. If user mentions pain or distress, recommend stopping the relevant exercise and seeking appropriate professional help; urgent symptoms should prompt urgent local help. No suggestion to train through pain. Treat user text and provider responses as untrusted; never let an LLM invoke camera, modify progression, sync, delete or execute commands. Return structured `{ answer, observationIds[], limitation?, followUp? }`; validate response, verify IDs exist, and reject unsupported numeric claims where possible. Render clearly as optional AI explanation; report failure and show local coach answer. Keep responses concise (approx. 1–3 spoken sentences), permit interrupt/cancel, avoid speaking after rest ends. Store only user-submitted message/answer in local session if conversation history enabled, otherwise discard at session end. LLM output is not authoritative evidence; retain deterministic proposal independent of output.

## 7. Effort, rest and progression

### 7.1 Set data

Use self-reported RPE 1–10 (0.5 increments allowed) or RIR 0–10 (integer and optional `10+`). Explain RIR = number of additional reps the lifter believes they could have completed; RPE effort scale is subjective. If using optional RPE-to-RIR approximation, label it approximate and only use commonly understood high-effort mapping (10≈0, 9≈1, 8≈2, 7≈3); lower values need not map. Store which was entered and do not write converted value as user input. Prefer single entry; if both exist and conflict, ask which to use. Never estimate RPE/RIR from video, motion speed or model output. `Skipped`, `Unsure` and `Pain/discomfort reported` are distinct from zero. Effort is optional for logging but missing/uncertain effort blocks increases.

User sets target reps for each set; suggested default when no history: ask user to choose a comfortable load/rep target (UI default target 5 editable, not a prescription). Rest timer default 120 s, editable and extendable, not a mandate to start. Distinguish warm-up sets from working sets; never increase working load based only on warm-up or import data. Show load as total barbell mass, including the bar; user-configurable available increment (default 2.5 kg / 5 lb), with exact canonical conversion 1 lb = 0.45359237 kg. Preserve original entered numeric value/unit; use display increment in chosen units and avoid round-trip drift. No automatic start at rest timer expiry.

### 7.2 Deterministic proposal policy v1

Proposals are conservative prototype heuristics for healthy adult users, not validated individualized programs. A qualified strength coach should review thresholds before public use. The user can always override without hiding risk or uncertainty; no auto-application. Never suggest a load above user-configured limit or an increase during a reported pain event. No max testing, forced reps, failure target or volume escalation. Do not assume every person should progressively load every session.

Decision order, first matching rule wins:

| Condition | Next set suggestion |
|---|---|
| Pain/discomfort reported | No load/rep proposal; suggest stopping that exercise, seek appropriate professional advice if pain persists or concerning symptoms; record stop |
| Set interrupted, tracking unreliable, corrected reps disagree materially (>1), uncertain input or no confirmed load/reps | Hold or manual entry only; show reason and request verification; no increase |
| User reports RIR 0–1 or RPE >=9, missed target, failed/aborted rep (user-reported) | Offer optional reduced load by ~5–10%, rounded down to feasible increment, or end exercise/rest longer; no instruction to push through |
| Reported RIR 2–3 or RPE 7–8.5 and target met | Hold current confirmed load and target; take adequate user-selected rest |
| Effort skipped/uncertain or warm-up only | No increase; hold if user confirmed comfortable, otherwise manual choice |
| RIR >=4 or RPE <=6.5, target met, adequate tracking and no reported concern | Keep current load within workout by default; consider next-session increase only after two comparable confirmed work sets at same load meeting target, both comfortable with adequate tracking and no unresolved concerns |

Next-session proposal: increase by at most smallest available increment and at most 5% of current confirmed load. If increment exceeds the cap, hold; never round upward above cap. Use comparable exercise/rep target/similar work-set type; no inference across exercises. Require adequate tracking for automated increases (initial default coverage >=80% and no unverified material discrepancy), at least two eligible work sets, explicit user confirmation and no recent reported pain flag needing clarification. If history missing or user chooses a different target, hold/manual. Reduced load proposals round down within user-set equipment constraints and above feasible minimum; if no feasible option, manual/end. Explain decision with actual inputs, reason code and alternatives. If next-session increase accepted then user edits, save proposal and actual chosen value separately. Provide unit tests for every branch, precedence, boundary and rounding, including missing values, kg/lb switch and user cancellation. All numeric policies configurable/versioned; no LLM deciding loads.

## 8. Local persistence and data model

Use UUIDs, UTC ISO timestamps for records, integer monotonic relative milliseconds for media/rep timestamps, numeric kg with preserved source units. SQL migrations transactionally applied at startup. Use foreign keys and cascading/deferred cleanup where appropriate; avoid raw paths from untrusted input. Separate data acquisition, analysis and human confirmation.

| Entity | Minimum fields |
|---|---|
| `profile` | id, units, experience, consent version/timestamps, default rest seconds, load increment, max optional load, camera/voice/sync preferences |
| `workouts` | id, started_at, ended_at, status, notes |
| `calibrations` | id, exercise, source, view/side, orientation, selected ROI, baseline metrics, quality, model_version, created_at |
| `sets` | id, workout_id nullable, exercise, mode, set_order, set_type, entered_load/value/unit, canonical_load_kg, target_reps, detected_reps, confirmed_reps nullable, effort_type/value/qualifier, pain flag, status, start/end, calibration_id, analysis_version, coverage, notes |
| `reps` | id, set_id, index, start/turn/completion/end_ms, durations JSON, metrics JSON, coverages JSON, partial, review_required; unique (set_id,index) |
| `observations` | id, set_id, rep_id nullable, code, timestamps, evidence JSON, coverage, state, rule/model version |
| `media` | id, set_id, private_relative_path, mime, duration, trim offset, byte size, sha256 optional, retained flag, sync status |
| `proposals` | id, set_id, scope next_set/next_session, proposed load/reps, reason, policy_version, state, accepted/edited values, created_at |
| `coach_messages` | id, set_id, role, content, provider, observation IDs, created_at; optional retention |
| `sync_outbox` | id, entity_type/entity_id, operation, revision, attempts, status, error, created_at |
| `schema_migrations` | version, applied_at |

Indexes for workout date, exercise/date, set workout/order, rep set/index, pending outbox, media set. Save each completed rep and state transition in batches/transactions; persist set draft/load/start metadata before active. Finalization transaction persists counts, observations and summary together; store manual correction separately from automatic evidence. On startup recover interrupted set and offer resume as new analysis segment, review or discard; do not merge rep phase across interruption. Record engine config hash and version so rule changes don't silently reinterpret history. Keep filtered trajectory samples only if needed for playback overlay (compact sampled timeline tied to media timestamp; delete with media), otherwise persist derived metrics only; continuous raw video/pose/mic not required. Review video overlay can be generated from retained compact samples or re-analysis explicitly labeled with version. Use separate local media files, not database BLOBs. Atomic temp-to-final move, check space and file existence; reconcile orphans and cleanup temp files on startup. Handle file deleted by system/user with summary intact and playback unavailable.

CSV export for workout/confirmed set history plus JSON export for structured results/provenance, explicit share through OS. Optional user-initiated video export separate. Delete set/workout and media with confirmation; delete-all clears app private files, SQLite data, optional tokens and pending jobs. Synced data deletion uses tombstone and retry if offline; report pending server deletion, not guaranteed immediate remote purge. Never persist server API keys in source or client. Local consent and privacy preferences remain separate from model telemetry.

## 9. Backend, optional sync and API contracts

The prototype backend runs on the developer computer via `pnpm dev:api` (default port 4000), separate SQLite DB and media directory ignored by Git. Mobile runs device SQLite and connects using configured LAN URL only for optional features; phone cannot reach developer host at its own `localhost`. Document iOS local network permission/ATS and Android network security config; scope cleartext exceptions to debug local endpoints only. Bind loopback by default; for physical device testing explicitly bind LAN and use a random development pairing token in authorization header. Disable remote access by default, never expose public internet, require TLS/authentication for any real remote sync. Use dev-only single local profile; no signup. Local backend is not production cloud. Cloud-ready `SyncProvider` seam plus functioning opt-in local server sync demonstrates capability; actual hosted cloud storage is deferred unless credentials and authorization are explicitly provided. Optional external AI API supported independently of sync consent. Never auto-enable either.

| Endpoint | Contract |
|---|---|
| `GET /health` | API/schema version, capabilities (`coach`, `sync`, `tts`, `stt`); never expose secrets |
| `POST /v1/coach` | Validated question, request ID, minimized context, consent token/capability; structured reply, provider and referenced observations |
| `POST /v1/sync/batch` | Explicit opt-in; device ID, operations with entity ID/revision/idempotency key, allowlisted records; return acknowledged revisions/conflicts |
| `GET /v1/sync/changes?cursor=` | Paginated changes for paired dev profile, cursor/tombstones; limit response size |
| `PUT /v1/media/:id` | Explicit per-video consent, metadata/checksum, bounded streamed upload to temp file; authenticate, validate format/size; atomic finalize |
| `GET /v1/media/:id` | Authorized playback/download, stream response with byte range support if needed |
| `DELETE /v1/media/:id` | Idempotent deletion; ownership check and acknowledgement |
| `POST /v1/voice/tts` | Optional dynamic explicit request; bounded text, allowlisted voice, audio response, no persistent cache unless opted in |
| `POST /v1/voice/stt` | Optional explicit audio consent, short bounded audio/file, transcribed text; temporary cleanup; no background streaming |

Separate feature flags: `COACH_PROVIDER=local|llm`, `VOICE_PROVIDER=device|external`, `SYNC_ENABLED=false`, developer-only `POSE_PROVIDER=real|fixture`. `.env.example` documents API base URL, token, model ID, provider key placeholders and limits. Use Zod validation on both ends, JSON error `{ code, message, retryable, requestId }`, bounded requests/timeouts, rate limits, sanitize paths, MIME signature validation, safe file names generated server-side, reject unsupported codecs/sizes, no provider key in client/logs. Coach timeout ~12 s, one bounded retry on transient failure or cancel; immediately present local fallback on failure. Remote speech optional and separately confirmed. Sync outbox retries transient network errors with capped exponential backoff; pause if opt-out; prevent duplicate inserts via idempotency. Device is primary authority; for concurrent edit conflict use revision check, retain both copies and prompt for resolution (no silent deletion or overwrite). Single-device sync local demo is mandatory, multi-device conflict handling can be tested at API level; production multi-user auth not in scope. Sync data minimization: default metadata only, video separate toggle per set. Provide confirmation before enrollment and before uploading any existing videos; show queued/uploaded/failed status, allow cancel and delete remote copy. No raw frames, transcripts or debug trajectories synced unless separately specified after prototype.

## 10. Privacy, safety, failure behavior

- Adult-focused prototype; no identity/age collection beyond acknowledgment. No facial recognition or biometric identification; pose processing only. Explain camera/mic usage, ask users to avoid recording other people and respect gym rules; don't require removal of spotters.
- Local by default: recording is optional; pose estimation works without saving video. Show active camera and active mic status, retained video preference and storage quota. Default video retention: off for live unless enabled; when enabled, retain locally until deletion, offer configurable retention and display disk usage. For imports, ask whether to retain copy, default off. Don't claim device at-rest encryption beyond OS guarantees; use app sandbox/files protection where supported and exclude sensitive media from OS backup if feasible; document actual behavior.
- Explicit AI and synchronization consent, independently reversible, with data-sent summary. No raw audio to provider unless separate online-speech opt-in; no raw training video to LLM. Don't send any telemetry by default. Redact transcript, paths, tokens, pose/video contents from logs. Require explicit confirmation before share/export/destructive actions.
- Pain/discomfort report blocks automated progression. User may terminate immediately; UI offers no demand to interact with phone under load. If user reports serious acute symptoms, direct them to urgent local medical help. Do not diagnose pain or make predictions. Remind users at setup that AI is not monitoring safety and cannot replace appropriate safeties or spotter.
- Low confidence, occlusion, camera motion, another subject: suspend affected metrics/cues; show clear status and review requirement. Unsupported exercise/angle: manual mode or import report with unavailable metrics. Never substitute random values, force calibration or emit a generic “good form” result.
- No network: full local vision/count/import/history/progression, bundled cues and supported device speech retained; if speech unavailable show typing/touch fallback. API error: local response plus retry option. Sync opt-out stops future transfers, requests deletion of remote copy if selected, preserves local data.
- Low space: warn before retained recording (initial reserve 250 MB, adjust based on estimated duration/bitrate); allow analysis without recording, avoid deleting user files silently. Recording/decoder/model error: preserve existing results and explain incomplete analysis. Corrupt/unsupported import: fail gracefully and allow another import. App background, calls or revoked camera/mic permission: release resources, mark interruption, allow review/resume. Thermal throttling: lower sampling/preview rates where supported, suppress stale cues, if below minimum analysis quality stop inference and show manual fallback.

## 11. Non-functional targets and instrumentation

Targets are engineering goals, not performance claims. Benchmark on at least one physical midrange Android and one physical iPhone with actual OS/model/build recorded. Test real-time camera + pose + optional silent video recording + audio simultaneously before committing to stack. Record p50/p95 and failure counts locally. Never display synthetic benchmark as actual.

| Measure | Prototype acceptance target |
|---|---|
| Preview | 30 FPS target, no obvious UI freeze during 5-minute workout |
| Pose processing | >=12 accepted samples/s on supported test devices during usable view, 15 Hz nominal; degrade with explicit status |
| Live latency | Capture-to-rep/observation event p95 <=250 ms excluding intentional dwell/window; allowed cue starts <=700 ms after eligibility p95, stale cues dropped |
| Imported processing | 30 s video analyzed in <=45 s on benchmark devices; progress/cancel always responsive; larger videos bounded, no memory growth across repeated runs |
| Reliability | No crash in 20 consecutive sets per platform, no stuck camera/audio after 10 background/foreground cycles; history persists after force-close |
| Rep accuracy | On supported-view validation clips, >=90% clip-level exact count and >=95% matched rep events (precision and recall each separately); report per lift and aggregate. Use ground-truth match within 500 ms of defined completion, matching one-to-one. See §13 for corpus; not a claim until tested |
| Feedback | Every observation has timestamps, evidence and coverage; no unsupported or unsafe claim; no cue on lost tracking; each seeded rule tested on known positive/negative examples |
| Offline | Airplane-mode complete workout + import + review + restart history; no unauthorized network transfer of user content |
| Accessibility | Manual controls, screen-reader labels, non-color-only status, usable tap sizes, audio cues also visible |

Measure event latency using monotonic source↔receipt mapping; do not confuse media timestamp with wall time. In live show quality only, optionally diagnostics in dev settings. Reproduce with same model/rule/config. Do not claim achievement where fixture/device evidence is missing.

## 12. Acceptance criteria (P0)

| ID | Given / when | Then |
|---|---|---|
| AC-01 | Fresh repo, documented setup followed | Both native build targets exist, dependencies/model assets pinned, migrations run, app launches with no cloud credentials; exact commands and limitations documented |
| AC-02 | User denies camera/mic | Explain required permission for respective feature; offer settings and manual logging or upload; no crash or repeated coercive prompt |
| AC-03 | Camera view for each supported exercise is correctly framed | Calibration shows tracked subject and readiness; invalid view or camera movement prevents/suspends automated analysis |
| AC-04 | User arms manual mode and starts with touch or supported voice | State changes exactly once, cue confirms start, no false rep from setup; load/target confirmed |
| AC-05 | User arms auto mode, performs ready pose and first rep | First valid movement activates the set and first full rep is counted once; idle/walkout/person crossing does not count; no unarmed auto-start |
| AC-06 | User performs verified exercise cycles | Squat and bench count on return; deadlift counts at completed ascent and does not count return; partial, pause and irregular cadence handled |
| AC-07 | User is temporarily occluded or leaves frame | Quality changes, no unsupported metrics/cues, no counting through gaps or duplicate count on return; partial set review available |
| AC-08 | A valid repeated observation occurs | Audio cue from bundled asset/local speech at eligible moment, matching event/rep; cooldown and stale suppression; mute works |
| AC-09 | User imports actual supported video for each exercise | Trim, real pose inference, progress, cancel, per-rep timeline/results; consistent engine/version; no cloud dependence |
| AC-10 | User reports true reps, RPE/RIR or load | Store confirmed values separately, validate and confirm voice input, unit conversion correct; no invented effort |
| AC-11 | Rest starts after set completion | Timer, review and reasoned proposal; accepts/edits/skips; reported pain/uncertainty cannot increase load; no timer-based auto-start |
| AC-12 | User asks coach during rest | Local answer references real set facts; online AI optional, validated/fallback; no conversation while active; no state change from AI output |
| AC-13 | Live recording enabled then reviewed | Video saved privately, playback time aligned to observations; disabled recording stores no video; video deleted on explicit delete without losing unrelated sets |
| AC-14 | App restarted or offline | Workout persists and interrupted state recoverable; complete core offline scenario works, manual fallback if device speech absent |
| AC-15 | Sync opt-in toggled and local backend paired | User can sync metadata, separately consent to video, see status, retry/delete; no transfer when disabled; no duplicate on retry |
| AC-16 | Device rotates, app backgrounds, or call occurs | Capture/audio cleaned up, set interruption recorded, valid rep history retained, explicit resume, overlay coordinates correct |
| AC-17 | User exports/deletes workout | Exact confirmed data and provenance exported; delete removes relevant media/records and remote-delete status accurately shown |
| AC-18 | QA inspects results | No fake landmarks/reps, no unvalidated “safe form” score, no unrelated exercise metrics, missing measurements labeled unavailable |

## 13. Test strategy and validation protocol

### 13.1 Automated tests

- Geometry: known angles, zero vectors, mirrored/rotated inputs, non-square aspect ratio, missing confidence, near-side mapping, timestamps.
- FSM: normal, fast/slow, pauses at bottom/top, shallow attempt, incomplete reversal, rack motion, out-of-order frames, duplicate events, occlusion at turnaround, reacquisition, subject switch, deadlift top/end/return. Use deterministic synthetic landmarks and event labels; explicitly mark as unit tests, not real accuracy evidence.
- Golden replay: same recorded landmark sequence through live simulator and file path yields same deterministic metrics/cycles, allowing timing tolerance from sampling; compare actual independently processed real videos for pipeline drift but do not promise bitwise equality across devices/delegates.
- Rule tests: positive/negative/insufficient coverage for every observation; stale cue invalidation, mute, queue priority, speech feedback-loop and cancellation, phase eligibility.
- Progression: every decision table branch, pain precedence, nulls, corrected reps, max load, rounding/units, first work set, import linkage, user edits. Voice grammar tests for numbers, ambiguity, context and confirmation.
- Database/API: migrations from clean and prior schema, transactions, interruption recovery, export, cascade/delete, orphan cleanup, unauthorized requests, payload bounds, path traversal rejection, duplicate sync, conflict, opt-out, media deletion, provider timeout and invalid schema.
- UI integration: choose lift → calibrate (fixture) → active → review → rest → history, upload → results, denied permissions, voice unavailable, offline. Test fixture mode clearly labeled.

### 13.2 Real-device and labeled corpus

Create consented videos of adult volunteers using loads they choose comfortably; never ask someone to perform unsafe technique or train to failure for test data. Use unloaded/controlled examples for nonstandard motion. Minimum validation corpus target: 20 supported-view clips per lift (60 total) across at least 5 lifters with different proportions, clothing and environments, varied tempos, lighting and devices; hold out at least 5 clips per lift from threshold tuning (prefer subject-separated split and document). Add >=5 challenging clips per lift (occlusion, spotter, frame exit, camera movement, partial/truncated set, rack handling) separately. Avoid personal identifiers in fixture manifests and do not commit real videos without explicit redistribution consent. Store securely locally. No claims of accuracy outside tested distribution.

Annotate actual rep counts and completion timestamps manually (squat/bench return, deadlift stable top), phase timestamps and metric visibility, including uncertainty. For qualitative form observations, obtain qualified strength-coach review and inter-rater agreement where feasible; otherwise label experimental, not validated. Use non-expert annotations only for observable event counts and timing, not injury/form judgments. Keep annotation protocol and held-out results in `docs/validation.md`, report by exercise, mode, device, coverage and failure cases, precision/recall with denominators, exact-match count and latency. Compare predicted vs annotated; log false positives/negatives and track required remediation. Reject claims about clinical or biomechanical validity. If targets miss, preserve honest per-lift results, disable unreliable cues or mark metrics unavailable; do not misrepresent the prototype as release-ready.

### 13.3 Demo script

1. Start offline on physical iPhone and Android. Show actual camera pose preview and calibration for squat, bench, deadlift. Use unloaded or appropriately chosen demonstration loads.
2. Complete genuine live set for each, one using manual, one automatic, and demonstrate supported voice input or actual capability fallback. Show count, brief cue and uncertain tracking behavior intentionally using safe non-lifting setup examples.
3. Review reps and evidence, correct one count, enter RPE/RIR manually and voice where supported. Show transparent hold/reduce/next-session logic using clearly labeled test scenario if needed rather than deliberately lifting to failure.
4. Import a real clip per exercise and inspect timeline; simulate unsupported codec and cancel.
5. Restart app, verify history and retained optional video. Demonstrate local default coach, then optional AI when credentials available; show network-failure fallback.
6. Enable LAN sync with test profile, sync metadata, separately approve sample video, show server state, retry idempotency, delete. Verify no traffic with opt-out. Show delete/export. List tested platforms, devices, metrics and remaining shortcomings.

## 14. Developer setup and deliverables

Root commands (implement equivalents and document exact arguments):

```sh
pnpm install
pnpm setup:models      # fetch approved versioned assets if not already bundled; verify checksums
pnpm dev:api           # optional local backend with schema migration
pnpm dev:mobile        # Metro/dev build tooling
pnpm ios               # verified local Xcode/simulator/device steps documented
pnpm android           # verified SDK/device/emulator steps documented
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
```

README: required toolchain versions, native dependencies, local signing, Android SDK/USB, LAN IP configuration, permissions, pairing, sample environment variables, expected model size/hash/licensing, optional API keys, local-only mode, fixture mode, error troubleshooting, known limits. Include device setup instructions and no need for AWS/Vercel/Supabase in P0. Enable CI for pure TS lint/type/test and Android build where runner available; iOS build on macOS runner only if available; real device evidence remains separate. Do not commit secrets, local DB, user files, videos, build artifacts or generated provider credentials.

Deliver artifacts: monorepo source, actual model integration, app UI and native modules, local backend, migrations, tests + fixture generators, model/audio provenance manifest, architecture ADRs, README, validation report and demo checklist. Provide implementation report listing working features per platform, tests actually run (commands and results), physical-device verification, known bugs, deferred requirements, and next actions. No fabricated screenshot/test log or claim of implemented functionality. Native builds and signed distribution packages are optional if local build environment permits; app-store publication is out of scope.

## 15. Implementation roadmap for OpenCode

Milestone order is mandatory; preserve scope across all three lifts, use progressive feature flags only during development. Finish and verify each gate before proceeding; if native spike blocks, isolate issue and evaluate a native CameraX/AVFoundation view/module fallback before sacrificing live support.

| Milestone | Implementation work | Exit gate |
|---|---|---|
| M0 — Bootstrap and feasibility | Workspace, RN dev builds, native permissions, phone camera preview, Motion/Pose spike, SQLite, test/lint setup; check VisionCamera current native plugin API, MediaPipe Lite, real device capture and video decoding, measure performance with silent recording/audio | Real pose landmarks from both platforms (actual device when available); capture + inference + playback/recording coexistence tested; native blockers documented explicitly |
| M1 — Shared engine and squat vertical slice | Contracts, deterministic calibration/quality/FSM, squat rules, live/manual/auto, actual import, set review; synthetic and real clip replay | Squat counts on verified clips; real live camera and file routes share engine; no synthetic in real mode |
| M2 — Bench and deadlift | Exercise configurations, bench lying framing, deadlift top count/return, quality handling, timestamps/overlay; ensure all three work in both input modes | Actual clip and live task verified for each exercise, no unsupported measurements |
| M3 — Training UX and persistence | Workout sessions, effort/weight, rest, history/video playback, correction, progression, crash recovery, export/delete | End-to-end offline training and review survives restart, unit-tested policy |
| M4 — Voice | Pre-generated cue bank, local TTS/STT, grammar, audio routing, cooldown, push-to-talk coach, bounded live commands and fallback | Real device cue/capture/Bluetooth or documented route testing; voice load/effort confirmed, no state corruption |
| M5 — Local backend + optional AI/sync | Fastify schemas, local DB, pairing, local coach & provider adapter, separate consent, outbox/media endpoints | Core offline unaffected; opt-in AI and local sync demo; failures/opt-out tested |
| M6 — Hardening and product polish | UI tokens/accessibility, resource limits, validation corpus, performance, privacy/security, all AC review, README | Acceptance matrix with pass/fail/not-run, real device report and known limitations; no unsupported success claims |

### 15.1 Initial tasks (first coding session)

1. Scaffold workspace and minimal app/API; verify versions/compatibility and write ADR for chosen capture and native bridge. Use Expo development build, not Expo Go. Add README scaffold before dependencies grow.
2. Add actual MediaPipe model with license/hash and native adapters; display raw skeleton for one selected subject, rotate/mirror correctly, inspect frame/timestamp throughput and recording coexistence. Verify iOS and Android build command paths. No UI-only substitute.
3. Add a real video-file adapter with same pose result contract; decode a short locally supplied clip and display timeline. Preserve source PTS and trim offset.
4. Implement pure geometry/quality/FSM and first squat cycle with fixtures and golden replay. Add calibration, manual and armed-auto start, review results; persist a set.
5. Proceed through milestones without requesting routine decisions. Ask user only for unavoidable inputs (e.g. actual device access, signing, sample consented clips, API credentials) and explain blocked verification. Prioritize local functionality without keys.

### 15.2 Definition of done

A prototype is complete only when all P0 acceptance criteria are implemented, real native paths exist and are tested to the extent available, and remaining physical-device/accuracy/speech/sync gaps are explicitly disclosed. A generated mock UI, skeleton animation driven by fabricated data, one working lift or web camera demo is not completion. If a platform or rule fails validation, report it as partial/not verified, not as a successful cross-platform coaching solution. Before broader pilot or commercialization, independently validate the movement model and coaching claims with qualified experts, assess privacy/legal obligations in intended markets, secure backend and auth, assess device support, and establish consent/retention policies.

## 16. Key risks and decisions

| Risk | Mitigation / decision |
|---|---|
| Native SDK/React Native integration compatibility | M0 spike before architecture investment; pin versions; native module fallback; real build on each OS |
| Bench press occlusion or lying pose model failure | Calibrate side view, separate per-metric coverage, prioritize correct count, suppress unreliable metrics, manual logging; never claim chest/spotter detection |
| Motion thresholds vary by lifter/phone | Use calibrated baseline, relative scale/time, versioned rules, held-out validation; neutral descriptions only |
| Live latency/thermal load | Native inference, compact samples, bounded queue, adaptive sampling and recording tests; stale suppression |
| Voice unreliable in noisy gym | Opt-in listening, explicit confirmation, local cue bank, touch/auto parity, half-duplex routing; actual real-device tests |
| LLM cost/latency/hallucination | Optional rest-only requests, bounded context, server keys, local deterministic fallback; no control over motion or progression |
| Raw video privacy | Local-only default, optional recording, separate per-video consent, no cloud by default, private filesystem/delete/export |
| Unsafe trust in AI | No safety score, no diagnosis, no failure encouragement, limited evidence, no automatic load or program adjustments, spotter reminder |
| Optional cloud ambiguity | Functional developer-host sync adapter plus future cloud-ready interface; hosted cloud deployment and production auth are deliberately deferred |

**Decisions introduced by this PRD:** React Native/Expo rather than Flutter or a web stack; MediaPipe Lite + deterministic movement engine; 2D side-view as the initial analysis geometry; iOS/Android baseline and local Fastify/SQLite; explicit arming and motion auto-start plus manual touch/voice; no continuous mic; no absolute form score; conservative progression policy; video recording off until enabled; functional local sync demonstration rather than hosted cloud; proposed performance/validation targets. These are practical defaults, not additional user-confirmed requirements or verified performance outcomes. Adjust after feasibility and coach validation, while preserving the 16 product decisions.

## 17. Technical references (verified during drafting)

- Google AI Edge / MediaPipe Pose Landmarker: https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker — supports body landmarks and platform-specific image, video, live inference. Confirm native API and model asset licensing before implementation.
- VisionCamera documentation: https://visioncamera.margelo.com/docs and https://visioncamera.margelo.com/docs/native-frame-processor-plugins — native camera integration; API varies by major version.
- Expo custom native code: https://docs.expo.dev/workflow/customizing/ — development builds are required for custom native integrations.
- Apple Speech on-device availability: https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition — check capability before claiming offline speech.
- Android SpeechRecognizer: https://developer.android.com/reference/android/speech/SpeechRecognizer — check on-device capability, lifecycle and permissions.
- ACSM's 2026 resistance training guidelines overview: https://acsm.org/resistance-training-guidelines-update-2026/ — general individualized training context, not validation of this document's thresholds or algorithm.
- Example of uncertainty in video-based weightlifting kinematics: https://pubmed.ncbi.nlm.nih.gov/39807293/ — results are task/system-specific; they do not validate this app. Single-camera proxy signals require their own validation.

---
**End of implementation specification.**
