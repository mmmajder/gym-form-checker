import { z } from 'zod';

/**
 * Shared wire/domain contracts for the AI Strength Coach prototype.
 *
 * These schemas are the single source of truth for:
 *  - native -> JS pose samples (validated at the boundary in debug builds)
 *  - persisted set/rep/observation records
 *  - mobile <-> local Fastify backend DTOs
 *
 * They are intentionally free of React Native / Node imports so they can run
 * in the mobile app, the API and pure Node tests.
 */

export const EXERCISES = ['BACK_SQUAT', 'FLAT_BENCH', 'CONVENTIONAL_DEADLIFT'] as const;
export type Exercise = (typeof EXERCISES)[number];

export const EXERCISE_LABELS: Record<Exercise, string> = {
  BACK_SQUAT: 'Barbell back squat',
  FLAT_BENCH: 'Flat barbell bench press',
  CONVENTIONAL_DEADLIFT: 'Conventional barbell deadlift',
};

export const SIDES = ['LEFT', 'RIGHT'] as const;
export type Side = (typeof SIDES)[number];

export const POSE_SOURCES = ['LIVE', 'FILE'] as const;
export type PoseSource = (typeof POSE_SOURCES)[number];

export const QUALITY_STATES = ['GOOD', 'LIMITED', 'LOST'] as const;
export type QualityState = (typeof QUALITY_STATES)[number];

export const SESSION_STATES = [
  'IDLE',
  'CALIBRATING',
  'READY',
  'ARMED',
  'ACTIVE',
  'END_PENDING',
  'REVIEW',
  'REST',
  'COMPLETE',
  'CANCELLED',
  'INTERRUPTED',
  'ERROR',
] as const;
export type SessionState = (typeof SESSION_STATES)[number];

export const FILE_STATES = [
  'PICKED',
  'TRIMMED',
  'VALIDATING',
  'ANALYZING',
  'REVIEW',
  'CANCELLED',
  'ERROR',
] as const;
export type FileState = (typeof FILE_STATES)[number];

export const REP_PHASES = [
  'ANCHOR',
  'ECCENTRIC',
  'TURN',
  'CONCENTRIC',
  'FLOOR_SETUP',
  'ASCENT',
  'TOP',
  'RETURN',
] as const;
export type RepPhase = (typeof REP_PHASES)[number];

export const OBSERVATION_STATES = ['OBSERVED', 'LIMITED', 'NOT_ASSESSED'] as const;
export type ObservationState = (typeof OBSERVATION_STATES)[number];

export const EFFORT_TYPES = ['RPE', 'RIR', 'SKIPPED', 'UNSURE'] as const;
export type EffortType = (typeof EFFORT_TYPES)[number];

export const SET_TYPES = ['WARMUP', 'WORK'] as const;
export type SetType = (typeof SET_TYPES)[number];

export const SET_MODES = ['LIVE', 'IMPORTED', 'MANUAL'] as const;
export type SetMode = (typeof SET_MODES)[number];

export const UNITS = ['kg', 'lb'] as const;
export type Unit = (typeof UNITS)[number];

/** Exact canonical conversion (international avoirdupois pound). */
export const KG_PER_LB = 0.45359237;

export const MODEL_VERSION = 'pose_landmarker_lite/float16/1+sha256:59929e1d1ee9';
export const RULES_VERSION = 'rules-v1';
export const POLICY_VERSION = 'progression-v1';
export const CONFIG_VERSION = 'engine-config-v1';

export const landmarkSchema = z.object({
  id: z.number().int().min(0).max(32),
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite().optional(),
  visibility: z.number().min(0).max(1).optional(),
  presence: z.number().min(0).max(1).optional(),
});
export type Landmark = z.infer<typeof landmarkSchema>;

/**
 * Compact pose sample. Raw pixels never cross the native bridge.
 * `sourceTimeMs` is monotonic within a source (capture clock for LIVE,
 * presentation time for FILE) and is the only clock used for motion.
 */
export const poseSampleSchema = z.object({
  sampleId: z.number().int().nonnegative(),
  sourceTimeMs: z.number().finite().nonnegative(),
  source: z.enum(POSE_SOURCES),
  receivedAtMonotonicMs: z.number().finite().nonnegative().optional(),
  frameWidth: z.number().int().positive(),
  frameHeight: z.number().int().positive(),
  subjectId: z.string().nullable(),
  landmarks: z.array(landmarkSchema).max(33),
  modelVersion: z.string().min(1),
  /** Rotation applied by the decoder to present an upright image (degrees, clockwise). */
  rotationDeg: z.number().optional(),
});
export type PoseSample = z.infer<typeof poseSampleSchema>;

export const qualitySchema = z.object({
  state: z.enum(QUALITY_STATES),
  reasons: z.array(z.string()),
  validMetricIds: z.array(z.string()),
  subjectId: z.string().nullable(),
});
export type Quality = z.infer<typeof qualitySchema>;

export const calibrationSchema = z.object({
  id: z.string(),
  exercise: z.enum(EXERCISES),
  source: z.enum(POSE_SOURCES),
  side: z.enum(SIDES),
  orientation: z.enum(['LANDSCAPE_LEFT', 'LANDSCAPE_RIGHT', 'PORTRAIT']),
  roi: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).nullable(),
  torsoLengthPx: z.number().positive(),
  baselineAngles: z.record(z.string(), z.number().nullable()),
  anchor: z.record(z.string(), z.number().nullable()),
  quality: qualitySchema,
  modelVersion: z.string(),
  createdAt: z.string(),
});
export type Calibration = z.infer<typeof calibrationSchema>;

export const repEventSchema = z.object({
  id: z.string(),
  setId: z.string(),
  index: z.number().int().nonnegative(),
  exercise: z.enum(EXERCISES),
  startMs: z.number().nonnegative(),
  turnMs: z.number().nonnegative().optional(),
  completionMs: z.number().nonnegative(),
  endMs: z.number().nonnegative().optional(),
  phaseDurationsMs: z.record(z.string(), z.number().nullable()),
  metrics: z.record(z.string(), z.number().nullable()),
  coverage: z.record(z.string(), z.number()),
  partial: z.boolean(),
  reviewRequired: z.boolean(),
  ruleVersion: z.string(),
  modelVersion: z.string(),
});
export type RepEvent = z.infer<typeof repEventSchema>;

export const observationSchema = z.object({
  id: z.string(),
  setId: z.string(),
  repId: z.string().optional(),
  code: z.string(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  metricIds: z.array(z.string()),
  evidence: z.record(z.string(), z.union([z.number(), z.string()])),
  coverage: z.number().min(0).max(1),
  state: z.enum(OBSERVATION_STATES),
  allowedLiveCueId: z.string().optional(),
  explanation: z.string(),
});
export type Observation = z.infer<typeof observationSchema>;

export const effortSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('RPE'), value: z.number().min(1).max(10) }),
  z.object({ type: z.literal('RIR'), value: z.number().min(0).max(10) }),
  z.object({ type: z.literal('SKIPPED') }),
  z.object({ type: z.literal('UNSURE') }),
]);
export type Effort = z.infer<typeof effortSchema>;

export const setSummarySchema = z.object({
  id: z.string(),
  workoutId: z.string().nullable(),
  exercise: z.enum(EXERCISES),
  mode: z.enum(SET_MODES),
  setType: z.enum(SET_TYPES),
  setOrder: z.number().int().nonnegative(),
  loadKg: z.number().min(0).max(500),
  enteredLoad: z.number().nullable(),
  enteredUnit: z.enum(UNITS).nullable(),
  targetReps: z.number().int().min(1).max(30),
  detectedReps: z.number().int().nonnegative(),
  confirmedReps: z.number().int().min(0).max(30).nullable(),
  effort: effortSchema.nullable(),
  painReported: z.boolean(),
  status: z.enum(['DRAFT', 'COMPLETE', 'INTERRUPTED', 'DISCARDED']),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  coverage: z.number().min(0).max(1),
  reps: z.array(repEventSchema),
  observations: z.array(observationSchema),
});
export type SetSummary = z.infer<typeof setSummarySchema>;

export const proposalSchema = z.object({
  id: z.string(),
  setId: z.string(),
  scope: z.enum(['NEXT_SET', 'NEXT_SESSION']),
  proposedLoadKg: z.number().min(0).max(500).nullable(),
  proposedReps: z.number().int().min(0).max(30).nullable(),
  reasonCode: z.string(),
  explanation: z.string(),
  policyVersion: z.string(),
  state: z.enum(['PROPOSED', 'ACCEPTED', 'EDITED', 'DISMISSED']),
  acceptedLoadKg: z.number().nullable(),
  acceptedReps: z.number().int().nullable(),
  createdAt: z.string(),
});
export type Proposal = z.infer<typeof proposalSchema>;

/* ------------------------------------------------------------------ */
/* Backend contracts                                                   */
/* ------------------------------------------------------------------ */

export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
  requestId: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  apiVersion: z.string(),
  schemaVersion: z.number(),
  capabilities: z.object({
    coach: z.enum(['local', 'llm']),
    sync: z.boolean(),
    tts: z.boolean(),
    stt: z.boolean(),
  }),
  modelVersion: z.string(),
  rulesVersion: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const coachObservationSchema = z.object({
  id: z.string(),
  code: z.string(),
  explanation: z.string(),
  coverage: z.number().min(0).max(1),
});

export const coachContextSchema = z.object({
  exercise: z.enum(EXERCISES),
  loadKg: z.number().min(0).max(500),
  targetReps: z.number().int().min(1).max(30),
  confirmedReps: z.number().int().min(0).max(30),
  effort: effortSchema.nullable(),
  coverage: z.number().min(0).max(1),
  observations: z.array(coachObservationSchema).max(20),
  progression: z
    .object({
      reasonCode: z.string(),
      explanation: z.string(),
      proposedLoadKg: z.number().min(0).max(500).nullable(),
      proposedReps: z.number().int().min(0).max(30).nullable(),
    })
    .nullable(),
  recentWorkSets: z
    .array(
      z.object({
        exercise: z.enum(EXERCISES),
        loadKg: z.number(),
        confirmedReps: z.number().int(),
        targetReps: z.number().int(),
        effort: effortSchema.nullable(),
      }),
    )
    .max(6),
});
export type CoachContext = z.infer<typeof coachContextSchema>;

export const coachRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  question: z.string().min(1).max(500),
  context: coachContextSchema,
  consent: z.literal(true),
});
export type CoachRequest = z.infer<typeof coachRequestSchema>;

export const coachResponseSchema = z.object({
  answer: z.string().min(1).max(1200),
  observationIds: z.array(z.string()).max(20),
  limitation: z.string().max(400).optional(),
  followUp: z.string().max(300).optional(),
  provider: z.enum(['local', 'llm']),
  requestId: z.string(),
});
export type CoachResponse = z.infer<typeof coachResponseSchema>;

export const syncOperationSchema = z.object({
  entityType: z.enum(['workout', 'set', 'observation', 'proposal', 'media_meta']),
  entityId: z.string().min(1).max(128),
  operation: z.enum(['upsert', 'delete']),
  revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(1).max(128),
  payload: z.record(z.string(), z.unknown()),
});
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const syncBatchRequestSchema = z.object({
  deviceId: z.string().min(1).max(128),
  operations: z.array(syncOperationSchema).min(1).max(50),
});
export type SyncBatchRequest = z.infer<typeof syncBatchRequestSchema>;

export const syncBatchResponseSchema = z.object({
  acknowledged: z.array(z.object({ idempotencyKey: z.string(), revision: z.number().int() })),
  conflicts: z.array(
    z.object({
      entityType: z.string(),
      entityId: z.string(),
      serverRevision: z.number().int(),
      clientRevision: z.number().int(),
    }),
  ),
  cursor: z.string(),
});
export type SyncBatchResponse = z.infer<typeof syncBatchResponseSchema>;

export const mediaMetaSchema = z.object({
  setId: z.string().min(1).max(128),
  mime: z.enum(['video/mp4', 'video/quicktime']),
  byteSize: z.number().int().positive().max(200 * 1024 * 1024),
  durationMs: z.number().int().nonnegative().max(120_000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type MediaMeta = z.infer<typeof mediaMetaSchema>;

export const ttsRequestSchema = z.object({
  text: z.string().min(1).max(300),
  voice: z.enum(['coach-neutral']).default('coach-neutral'),
});
export const sttRequestSchema = z.object({
  mime: z.enum(['audio/m4a', 'audio/wav', 'audio/mpeg']),
  audioBase64: z.string().min(1).max(4_000_000),
});

/* ------------------------------------------------------------------ */
/* Utilities                                                           */
/* ------------------------------------------------------------------ */

export function isExercise(value: unknown): value is Exercise {
  return typeof value === 'string' && (EXERCISES as readonly string[]).includes(value);
}

export function isSupportedVideoMime(mime: string): boolean {
  return mime === 'video/mp4' || mime === 'video/quicktime';
}

/** Rounds a numeric value to one decimal for user-facing display. */
export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Rounds to the nearest 5 (used for angles, never presented as precision). */
export function round5(value: number): number {
  return Math.round(value / 5) * 5;
}
