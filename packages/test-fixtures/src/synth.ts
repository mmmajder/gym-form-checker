import { MODEL_VERSION, type Exercise, type Landmark, type PoseSample } from '@asc/contracts';

/**
 * SYNTHETIC TEST FIXTURES.
 *
 * Every sequence produced by this module is generated from kinematic geometry
 * and is labelled `SYNTHETIC_TEST_FIXTURE`. These fixtures exist to test the
 * deterministic state machine and geometry. They are NOT accuracy evidence and
 * must never be used as real pose data in production paths.
 */

export const SYNTHETIC_LABEL = 'SYNTHETIC_TEST_FIXTURE' as const;

export type Vec2 = { x: number; y: number };

export type SyntheticRepPlan = {
  /** 0..1 of full target depth/excursion. */
  depth?: number;
  descentMs?: number;
  pauseMs?: number;
  ascentMs?: number;
  restMs?: number;
};

export type SyntheticOptions = {
  exercise: Exercise;
  side?: 'LEFT' | 'RIGHT';
  /** Start timestamp of the first sample. */
  startMs?: number;
  sampleHz?: number;
  frameWidth?: number;
  frameHeight?: number;
  /** Hold at the starting anchor before the first rep (calibration/arming). */
  leadInMs?: number;
  reps?: SyntheticRepPlan[];
  /** Deterministic pseudo-noise added to landmark normalized coordinates. */
  noiseAmplitude?: number;
  seed?: number;
  /** Windows where all landmarks are dropped (subject lost). */
  lostWindows?: Array<{ startMs: number; endMs: number }>;
  /** Windows where specific side landmarks lose visibility. */
  occludedWindows?: Array<{ startMs: number; endMs: number; keys: Array<'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle'> }>;
  /** Windows where samples are omitted entirely (simulates dropped frames). */
  gapWindows?: Array<{ startMs: number; endMs: number }>;
  /** Deadlift only: shift hip rise earlier than shoulder rise during ascent. */
  hipLead?: boolean;
  /** Override sample source. */
  source?: 'LIVE' | 'FILE';
  frameLabel?: string;
};

export type SyntheticSequence = {
  kind: typeof SYNTHETIC_LABEL;
  notice: string;
  exercise: Exercise;
  label: string;
  samples: PoseSample[];
  expected: {
    completedReps: number;
    partialReps: number;
    note: string;
  };
};

const DEFAULT_FRAME = { width: 1280, height: 720 };

function hash01(seed: number, n: number): number {
  // Deterministic LCG-style hash in [0, 1).
  const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

/** Two-link inverse kinematics: returns the knee/elbow position with the joint bending toward +x. */
export function solveJoint(proximal: Vec2, distal: Vec2, l1: number, l2: number): Vec2 {
  const dx = distal.x - proximal.x;
  const dy = distal.y - proximal.y;
  const d = Math.min(Math.hypot(dx, dy), l1 + l2 - 1e-6);
  const ux = dx / d;
  const uy = dy / d;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const base = { x: proximal.x + a * ux, y: proximal.y + a * uy };
  // Two perpendicular candidates; choose the one bending toward +x (forward in the side view).
  const p1 = { x: -uy, y: ux };
  const p2 = { x: uy, y: -ux };
  const perp = p1.x >= p2.x ? p1 : p2;
  return { x: base.x + h * perp.x, y: base.y + h * perp.y };
}

type SideKey = 'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle' | 'footIndex';

const SIDE_IDS: Record<'LEFT' | 'RIGHT', Record<SideKey, number>> = {
  LEFT: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, footIndex: 31 },
  RIGHT: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, footIndex: 32 },
};

type PosePoints = Partial<Record<SideKey, Vec2>>;

function toLandmarks(
  pts: PosePoints,
  side: 'LEFT' | 'RIGHT',
  frameWidth: number,
  frameHeight: number,
  noise: { amplitude: number; seed: number; n: number },
  visibility: number,
): Landmark[] {
  const ids = SIDE_IDS[side];
  const out: Landmark[] = [];
  for (const key of Object.keys(ids) as SideKey[]) {
    const p = pts[key];
    if (!p) continue;
    const nx = p.x / frameWidth + (hash01(noise.seed, noise.n * 31 + ids[key]) - 0.5) * noise.amplitude;
    const ny = p.y / frameHeight + (hash01(noise.seed + 7, noise.n * 37 + ids[key]) - 0.5) * noise.amplitude;
    out.push({
      id: ids[key],
      x: nx,
      y: ny,
      z: 0,
      visibility,
      presence: visibility,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Exercise kinematic poses                                            */
/* ------------------------------------------------------------------ */

/** Squat: depth 0 = standing anchor, 1 = deep bottom (hip below knee in the side view). */
function squatPose(depth: number): PosePoints {
  const ankle: Vec2 = { x: 650, y: 650 };
  // Hips travel back and down; facing +x (to the right).
  const hip: Vec2 = { x: 600 - 80 * depth, y: 310 + 250 * depth };
  const knee = solveJoint(hip, ankle, 180, 180);
  const lean = ((5 + 22 * depth) * Math.PI) / 180;
  const torso = 180;
  const shoulder: Vec2 = { x: hip.x + torso * Math.sin(lean), y: hip.y - torso * Math.cos(lean) };
  const foot: Vec2 = { x: 680, y: 655 };
  return { shoulder, hip, knee, ankle, footIndex: foot };
}

/** Bench: depth 0 = top lockout anchor, 1 = lowest observed position. */
function benchPose(depth: number): PosePoints {
  const shoulder: Vec2 = { x: 560, y: 360 };
  const hip: Vec2 = { x: 760, y: 360 };
  const wrist: Vec2 = { x: 575, y: 112 + 71.4 * depth };
  const elbow = solveJoint(shoulder, wrist, 130, 120);
  return { shoulder, hip, wrist, elbow };
}

/** Deadlift: rise 0 = floor setup, 1 = standing top. */
function deadliftPose(rise: number, hipLead = false): PosePoints {
  const r = smoothstep(rise);
  const ankle: Vec2 = { x: 612, y: 648 };
  const hipSetup: Vec2 = { x: 560, y: 520 };
  const hipTop: Vec2 = { x: 600, y: 430 };
  const shoulderSetup: Vec2 = { x: 704, y: 412 };
  const shoulderTop: Vec2 = { x: 600, y: 250 };

  let hipT = r;
  let shoulderT = r;
  if (hipLead) {
    // Hip rises early while the shoulder stays low, then the shoulder catches up.
    hipT = smoothstep(Math.min(1, r * 1.8));
    shoulderT = smoothstep(Math.max(0, (r - 0.45) / 0.55));
  }
  const hip: Vec2 = {
    x: hipSetup.x + (hipTop.x - hipSetup.x) * hipT,
    y: hipSetup.y + (hipTop.y - hipSetup.y) * hipT,
  };
  const shoulder: Vec2 = {
    x: shoulderSetup.x + (shoulderTop.x - shoulderSetup.x) * shoulderT,
    y: shoulderSetup.y + (shoulderTop.y - shoulderSetup.y) * shoulderT,
  };
  const knee = solveJoint(hip, ankle, 110, 110);
  const foot: Vec2 = { x: 640, y: 655 };
  return { shoulder, hip, knee, ankle, footIndex: foot };
}

/* ------------------------------------------------------------------ */
/* Timeline engine                                                     */
/* ------------------------------------------------------------------ */

type FramePlan = {
  durationMs: number;
  poseAt: (progress: number) => PosePoints;
};

const DEFAULT_REPS: Record<Exercise, SyntheticRepPlan[]> = {
  BACK_SQUAT: [
    { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1200, restMs: 900 },
    { depth: 1, descentMs: 900, pauseMs: 300, ascentMs: 1100, restMs: 900 },
    { depth: 1, descentMs: 1100, pauseMs: 500, ascentMs: 1300, restMs: 900 },
  ],
  FLAT_BENCH: [
    { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 900 },
    { depth: 1, descentMs: 900, pauseMs: 300, ascentMs: 900, restMs: 900 },
    { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1100, restMs: 900 },
  ],
  CONVENTIONAL_DEADLIFT: [
    { depth: 1, descentMs: 700, pauseMs: 800, ascentMs: 1000, restMs: 1600 },
    { depth: 1, descentMs: 700, pauseMs: 800, ascentMs: 1000, restMs: 1600 },
    { depth: 1, descentMs: 700, pauseMs: 800, ascentMs: 1000, restMs: 1600 },
  ],
};

function anchorPose(exercise: Exercise): PosePoints {
  if (exercise === 'BACK_SQUAT') return squatPose(0);
  if (exercise === 'FLAT_BENCH') return benchPose(0);
  return deadliftPose(1);
}

function buildFrames(exercise: Exercise, opts: Required<Pick<SyntheticOptions, 'leadInMs' | 'reps'>>, hipLead: boolean): FramePlan[] {
  const frames: FramePlan[] = [];
  const anchor = anchorPose(exercise);
  if (opts.leadInMs > 0) {
    frames.push({ durationMs: opts.leadInMs, poseAt: () => anchor });
  }
  for (let repIndex = 0; repIndex < opts.reps.length; repIndex++) {
    const rep = opts.reps[repIndex] ?? {};
    const depth = rep.depth ?? 1;
    const descent = rep.descentMs ?? 1000;
    const pause = rep.pauseMs ?? 300;
    const ascent = rep.ascentMs ?? 1000;
    const rest = rep.restMs ?? 800;
    if (exercise === 'CONVENTIONAL_DEADLIFT') {
      // Only the first rep hinges down from standing; later reps start at the setup anchor.
      // descentMs = hinge down; pauseMs = setup hold; ascentMs = pull; restMs = return + setup hold.
      const setup = deadliftPose(0, false);
      if (repIndex === 0) {
        frames.push({
          durationMs: descent,
          poseAt: (p) => deadliftPose(1 - smoothstep(p), false),
        });
      }
      frames.push({ durationMs: pause, poseAt: () => setup });
      frames.push({
        durationMs: ascent,
        poseAt: (p) => deadliftPose(depth * smoothstep(p), hipLead),
      });
      frames.push({ durationMs: 600, poseAt: () => deadliftPose(depth, hipLead) });
      frames.push({
        durationMs: Math.max(600, rest - 600),
        poseAt: (p) => {
          // Return to setup, then hold it (captured by the tracker's setup window).
          if (p < 0.55) return deadliftPose(depth * (1 - smoothstep(p / 0.55)), false);
          return setup;
        },
      });
    } else {
      const poseFn = exercise === 'BACK_SQUAT' ? squatPose : benchPose;
      frames.push({
        durationMs: descent,
        poseAt: (p) => poseFn(depth * smoothstep(p)),
      });
      frames.push({ durationMs: pause, poseAt: () => poseFn(depth) });
      frames.push({
        durationMs: ascent,
        poseAt: (p) => poseFn(depth * (1 - smoothstep(p))),
      });
      frames.push({ durationMs: rest, poseAt: () => poseFn(0) });
    }
  }
  return frames;
}

export function buildSyntheticSequence(opts: SyntheticOptions): SyntheticSequence {
  const exercise = opts.exercise;
  const side = opts.side ?? 'RIGHT';
  const frameWidth = opts.frameWidth ?? DEFAULT_FRAME.width;
  const frameHeight = opts.frameHeight ?? DEFAULT_FRAME.height;
  const startMs = opts.startMs ?? 1000;
  const sampleHz = opts.sampleHz ?? 15;
  const leadInMs = opts.leadInMs ?? 2400;
  const reps = opts.reps ?? DEFAULT_REPS[exercise];
  const noiseAmplitude = opts.noiseAmplitude ?? 0;
  const seed = opts.seed ?? 1;
  const frames = buildFrames(exercise, { leadInMs, reps }, opts.hipLead ?? false);
  const totalDuration = frames.reduce((acc, f) => acc + f.durationMs, 0);
  const dt = 1000 / sampleHz;
  const count = Math.floor(totalDuration / dt);

  const cumulative: number[] = [];
  let acc = 0;
  for (const f of frames) {
    acc += f.durationMs;
    cumulative.push(acc);
  }

  const samples: PoseSample[] = [];
  for (let i = 0; i <= count; i++) {
    const t = Math.round(i * dt);
    let frameIndex = frames.findIndex((_, idx) => t < (cumulative[idx] ?? Infinity));
    if (frameIndex === -1) frameIndex = frames.length - 1;
    const frame = frames[frameIndex];
    if (!frame) continue;
    const prevEnd = frameIndex === 0 ? 0 : (cumulative[frameIndex - 1] ?? 0);
    const progress = Math.min(1, Math.max(0, (t - prevEnd) / frame.durationMs));
    const sourceTime = startMs + t;

    const inGap = (opts.gapWindows ?? []).some((w) => sourceTime >= w.startMs && sourceTime <= w.endMs);
    if (inGap) continue;

    const lost = (opts.lostWindows ?? []).some((w) => sourceTime >= w.startMs && sourceTime <= w.endMs);
    const occluded = (opts.occludedWindows ?? []).some(
      (w) => sourceTime >= w.startMs && sourceTime <= w.endMs,
    );
    let pts: PosePoints = frame.poseAt(progress);
    let visibility = 0.95;
    if (occluded) {
      const window = (opts.occludedWindows ?? []).find((w) => sourceTime >= w.startMs && sourceTime <= w.endMs);
      if (window) {
        pts = { ...pts };
        for (const key of window.keys) delete pts[key];
      }
    }
    if (lost) {
      pts = {};
      visibility = 0;
    }

    const landmarks = toLandmarks(
      pts,
      side,
      frameWidth,
      frameHeight,
      { amplitude: noiseAmplitude, seed, n: i },
      visibility,
    );

    samples.push({
      sampleId: i,
      sourceTimeMs: sourceTime,
      source: opts.source ?? 'LIVE',
      receivedAtMonotonicMs: sourceTime,
      frameWidth,
      frameHeight,
      subjectId: lost ? null : 'subject-1',
      landmarks,
      modelVersion: MODEL_VERSION,
    });
  }

  const fullReps = reps.filter((r) => (r.depth ?? 1) >= 0.5).length;
  const partialReps = reps.length - fullReps;
  return {
    kind: SYNTHETIC_LABEL,
    notice:
      'Synthetic kinematic landmarks for deterministic unit tests only. Not real pose data; not accuracy evidence.',
    exercise,
    label: opts.frameLabel ?? `${exercise} synthetic (${reps.length} planned attempts)`,
    samples,
    expected: {
      completedReps: fullReps,
      partialReps,
      note: 'Expected counts for the default thresholds; tests assert these explicitly.',
    },
  };
}

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

export const PRESETS = {
  squatThreeReps: (): SyntheticSequence =>
    buildSyntheticSequence({ exercise: 'BACK_SQUAT', frameLabel: 'squat 3 controlled reps' }),
  squatFiveReps: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'BACK_SQUAT',
      reps: [
        { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1200, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1200, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1200, restMs: 800 },
        { depth: 1, descentMs: 900, pauseMs: 300, ascentMs: 1100, restMs: 800 },
        { depth: 0.62, descentMs: 700, pauseMs: 100, ascentMs: 700, restMs: 800 },
      ],
      frameLabel: 'squat 5 reps with one reduced range',
    }),
  squatSlowRep: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'BACK_SQUAT',
      reps: [
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1700, restMs: 800 },
      ],
      frameLabel: 'squat 4 reps with a slow ascent',
    }),
  squatShallowDepthProxy: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'BACK_SQUAT',
      reps: [{ depth: 0.55, descentMs: 900, pauseMs: 300, ascentMs: 900, restMs: 800 }],
      frameLabel: 'squat half-depth rep for depth proxy',
    }),
  squatPartial: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'BACK_SQUAT',
      reps: [{ depth: 0.13, descentMs: 700, pauseMs: 150, ascentMs: 700, restMs: 800 }],
      frameLabel: 'squat incomplete attempt',
    }),
  benchThreeReps: (): SyntheticSequence =>
    buildSyntheticSequence({ exercise: 'FLAT_BENCH', frameLabel: 'bench 3 controlled reps' }),
  benchFiveReps: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'FLAT_BENCH',
      reps: [
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 800 },
        { depth: 1, descentMs: 1000, pauseMs: 300, ascentMs: 1000, restMs: 800 },
        { depth: 1, descentMs: 900, pauseMs: 300, ascentMs: 900, restMs: 800 },
        { depth: 0.6, descentMs: 700, pauseMs: 150, ascentMs: 700, restMs: 800 },
      ],
      frameLabel: 'bench 5 reps with one reduced range',
    }),
  benchPartial: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'FLAT_BENCH',
      reps: [{ depth: 0.17, descentMs: 700, pauseMs: 150, ascentMs: 700, restMs: 800 }],
      frameLabel: 'bench incomplete attempt',
    }),
  deadliftThreeReps: (): SyntheticSequence =>
    buildSyntheticSequence({ exercise: 'CONVENTIONAL_DEADLIFT', frameLabel: 'deadlift 3 reps' }),
  deadliftHipLead: (): SyntheticSequence => buildDeadliftHipLead(),
  squatWithLoss: (): SyntheticSequence =>
    buildSyntheticSequence({
      exercise: 'BACK_SQUAT',
      reps: [
        { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1200, restMs: 1200 },
        { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1200, restMs: 2600 },
        { depth: 1, descentMs: 1000, pauseMs: 400, ascentMs: 1200, restMs: 1200 },
      ],
      // startMs 1000, lead-in 2400: rep 2 ascent runs ~8300..9500; lose the subject for 1 s mid-ascent.
      // Rep 2 becomes a partial; reacquisition needs 1 s stable + 0.5 s anchor, then rep 3 counts.
      lostWindows: [{ startMs: 8700, endMs: 9700 }],
      frameLabel: 'squat 3 reps with mid-rep tracking loss',
    }),
} as const;

// Make hipLead meaningful for the deadlift preset by patching its build options.
export function buildDeadliftHipLead(): SyntheticSequence {
  return buildSyntheticSequence({
    exercise: 'CONVENTIONAL_DEADLIFT',
    hipLead: true,
    reps: [
      { depth: 1, descentMs: 700, pauseMs: 800, ascentMs: 1200, restMs: 1600 },
      { depth: 1, descentMs: 700, pauseMs: 800, ascentMs: 1200, restMs: 1600 },
      { depth: 1, descentMs: 700, pauseMs: 800, ascentMs: 1200, restMs: 1600 },
    ],
    frameLabel: 'deadlift 3 reps with early hip rise',
  });
}
