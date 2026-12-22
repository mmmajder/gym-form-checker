import * as Crypto from 'expo-crypto';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type {
  Calibration,
  Effort,
  Exercise,
  Observation,
  Proposal,
  RepEvent,
  SetMode,
  SetSummary,
  SetType,
  Side,
  Unit,
} from '@asc/contracts';
import {
  MODEL_VERSION,
  POLICY_VERSION,
  RULES_VERSION,
  coachContextSchema,
  effortSchema,
  type CoachContext,
} from '@asc/contracts';
import { MIGRATIONS, SCHEMA_VERSION } from './schema';
import type {
  CoachMessageRow,
  MediaRow,
  ObservationRow,
  OutboxRow,
  ProfileRow,
  ProposalRow,
  RepRow,
  SetRow,
  WorkoutRow,
} from './schema';

export const DB_NAME = 'asc.db';
export const LOCAL_PROFILE_ID = 'local';
export const CONSENT_VERSION = 'prototype-v1';

export type AppProfile = {
  id: string;
  units: Unit;
  experience: string | null;
  defaultRestSeconds: number;
  loadIncrementKg: number;
  maxLoadKg: number | null;
  consentVersion: string | null;
  consentAt: string | null;
  cameraSide: Side;
  autoStart: boolean;
  voiceEnabled: boolean;
  hapticsEnabled: boolean;
  videoRetention: boolean;
  videoRetentionDays: number | null;
  syncEnabled: boolean;
  videoSyncEnabled: boolean;
  aiConsent: boolean;
  externalVoiceConsent: boolean;
  apiBaseUrl: string;
  updatedAt: string;
};

export type StoredSet = SetSummary & {
  notes: string | null;
  interrupted: boolean;
  effortConflicted: boolean;
  comfortable: boolean | null;
  failedRepReported: boolean;
  calibrationId: string | null;
  analysisVersion: string | null;
  sourceUri: string | null;
  revision: number;
  updatedAt: string;
};

export type StoredWorkout = {
  id: string;
  startedAt: string;
  endedAt: string | null;
  status: 'ACTIVE' | 'COMPLETE' | 'DISCARDED';
  notes: string | null;
  revision: number;
  updatedAt: string;
};

export type StoredMedia = {
  id: string;
  setId: string;
  relativePath: string;
  mime: 'video/mp4' | 'video/quicktime';
  durationMs: number;
  trimStartMs: number;
  trimEndMs: number | null;
  byteSize: number;
  sha256: string | null;
  retained: boolean;
  syncStatus: 'LOCAL_ONLY' | 'PENDING' | 'UPLOADED' | 'FAILED' | 'DELETED';
  remoteDeleted: boolean;
  createdAt: string;
};

export type StoredProposal = Proposal & { updatedAt: string };

export type StoredCalibration = Calibration & { createdAt: string };

export type StoredCoachMessage = {
  id: string;
  setId: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string | null;
  observationIds: string[];
  limitation: string | null;
  createdAt: string;
};

export type PendingOutboxItem = {
  id: string;
  entityType: OutboxRow['entity_type'];
  entityId: string;
  operation: 'upsert' | 'delete';
  revision: number;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  attempts: number;
  status: 'pending' | 'failed';
  error: string | null;
  createdAt: string;
};

export function newId(prefix: string): string {
  return `${prefix}_${Crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

let database: SQLiteDatabase | null = null;

export async function initDatabase(dbName: string = DB_NAME): Promise<SQLiteDatabase> {
  if (database) return database;
  const db = await openDatabaseAsync(dbName);
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL);',
  );
  const appliedRows = await db.getAllAsync<{ version: number; applied_at: string }>(
    'SELECT version, applied_at FROM schema_migrations',
  );
  const applied = new Set(appliedRows.map((r) => r.version));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.withTransactionAsync(async () => {
      await db.execAsync(migration.sql);
      await db.runAsync(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        migration.version,
        nowIso(),
      );
    });
  }
  await ensureProfile(db);
  database = db;
  return db;
}

export function setDatabaseForTests(db: SQLiteDatabase | null): void {
  database = db;
}

export function getDb(): SQLiteDatabase {
  if (!database) throw new Error('Database has not been initialized');
  return database;
}

export async function schemaVersion(): Promise<number> {
  const row = await getDb().getFirstAsync<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations');
  return row?.v ?? 0;
}

export { SCHEMA_VERSION };

async function ensureProfile(db: SQLiteDatabase): Promise<void> {
  const existing = await db.getFirstAsync<ProfileRow>('SELECT * FROM profile WHERE id = ?', LOCAL_PROFILE_ID);
  if (existing) return;
  await db.runAsync(
    `INSERT INTO profile (id, units, default_rest_seconds, load_increment_kg, camera_side, auto_start, voice_enabled, haptics_enabled, video_retention, sync_enabled, video_sync_enabled, ai_consent, external_voice_consent, api_base_url, updated_at)
     VALUES (?, 'kg', 120, 2.5, 'RIGHT', 0, 0, 1, 0, 0, 0, 0, 0, '', ?)`,
    LOCAL_PROFILE_ID,
    nowIso(),
  );
}

/* ----------------------------- profile ----------------------------- */

function mapProfile(row: ProfileRow): AppProfile {
  return {
    id: row.id,
    units: row.units,
    experience: row.experience,
    defaultRestSeconds: row.default_rest_seconds,
    loadIncrementKg: row.load_increment_kg,
    maxLoadKg: row.max_load_kg,
    consentVersion: row.consent_version,
    consentAt: row.consent_at,
    cameraSide: row.camera_side,
    autoStart: Boolean(row.auto_start),
    voiceEnabled: Boolean(row.voice_enabled),
    hapticsEnabled: Boolean(row.haptics_enabled),
    videoRetention: Boolean(row.video_retention),
    videoRetentionDays: row.video_retention_days,
    syncEnabled: Boolean(row.sync_enabled),
    videoSyncEnabled: Boolean(row.video_sync_enabled),
    aiConsent: Boolean(row.ai_consent),
    externalVoiceConsent: Boolean(row.external_voice_consent),
    apiBaseUrl: row.api_base_url,
    updatedAt: row.updated_at,
  };
}

export async function getProfile(): Promise<AppProfile> {
  const row = await getDb().getFirstAsync<ProfileRow>('SELECT * FROM profile WHERE id = ?', LOCAL_PROFILE_ID);
  if (!row) throw new Error('Profile missing');
  return mapProfile(row);
}

export async function updateProfile(patch: Partial<Omit<AppProfile, 'id' | 'updatedAt'>>): Promise<AppProfile> {
  const current = await getProfile();
  const next = { ...current, ...patch, updatedAt: nowIso() };
  await getDb().runAsync(
    `UPDATE profile SET units = ?, experience = ?, default_rest_seconds = ?, load_increment_kg = ?, max_load_kg = ?,
       consent_version = ?, consent_at = ?, camera_side = ?, auto_start = ?, voice_enabled = ?, haptics_enabled = ?,
       video_retention = ?, video_retention_days = ?, sync_enabled = ?, video_sync_enabled = ?, ai_consent = ?,
       external_voice_consent = ?, api_base_url = ?, updated_at = ? WHERE id = ?`,
    next.units,
    next.experience,
    next.defaultRestSeconds,
    next.loadIncrementKg,
    next.maxLoadKg,
    next.consentVersion,
    next.consentAt,
    next.cameraSide,
    next.autoStart ? 1 : 0,
    next.voiceEnabled ? 1 : 0,
    next.hapticsEnabled ? 1 : 0,
    next.videoRetention ? 1 : 0,
    next.videoRetentionDays,
    next.syncEnabled ? 1 : 0,
    next.videoSyncEnabled ? 1 : 0,
    next.aiConsent ? 1 : 0,
    next.externalVoiceConsent ? 1 : 0,
    next.apiBaseUrl,
    next.updatedAt,
    LOCAL_PROFILE_ID,
  );
  return next;
}

/* ----------------------------- sync state ---------------------------- */

export async function getSyncState(key: string): Promise<string | null> {
  const row = await getDb().getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', key);
  return row?.value ?? null;
}

export async function setSyncState(key: string, value: string): Promise<void> {
  await getDb().runAsync(
    'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value,
  );
}

export async function getDeviceId(): Promise<string> {
  let id = await getSyncState('deviceId');
  if (!id) {
    id = newId('dev');
    await setSyncState('deviceId', id);
  }
  return id;
}

/* ----------------------------- outbox ------------------------------ */

function idempotencyFor(entityType: string, entityId: string, revision: number, operation: string): string {
  return `${entityType}:${entityId}:${revision}:${operation}`;
}

/**
 * Queues a local mutation for the opt-in sync outbox. This never performs a
 * network transfer. Previous pending entries for the same entity are replaced
 * (the latest snapshot supersedes them); deletes are kept as explicit
 * tombstones until acknowledged by a server.
 */
export async function enqueueOutbox(
  entityType: OutboxRow['entity_type'],
  entityId: string,
  operation: 'upsert' | 'delete',
  revision: number,
  payload: Record<string, unknown>,
): Promise<void> {
  const db = getDb();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    if (operation === 'delete') {
      await db.runAsync(
        "DELETE FROM sync_outbox WHERE entity_type = ? AND entity_id = ? AND operation = 'upsert' AND status = 'pending'",
        entityType,
        entityId,
      );
    } else {
      await db.runAsync(
        "DELETE FROM sync_outbox WHERE entity_type = ? AND entity_id = ? AND operation = 'upsert' AND status = 'pending' AND revision <= ?",
        entityType,
        entityId,
        revision,
      );
    }
    await db.runAsync(
      `INSERT OR IGNORE INTO sync_outbox (id, entity_type, entity_id, operation, revision, payload_json, idempotency_key, attempts, status, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pending', NULL, ?)`,
      newId('obx'),
      entityType,
      entityId,
      operation,
      revision,
      JSON.stringify(payload),
      idempotencyFor(entityType, entityId, revision, operation),
      now,
    );
  });
}

function mapOutbox(row: OutboxRow): PendingOutboxItem {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    operation: row.operation,
    revision: row.revision,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    idempotencyKey: row.idempotency_key,
    attempts: row.attempts,
    status: row.status === 'failed' ? 'failed' : 'pending',
    error: row.error,
    createdAt: row.created_at,
  };
}

export async function listPendingOutbox(limit = 50): Promise<PendingOutboxItem[]> {
  const rows = await getDb().getAllAsync<OutboxRow>(
    "SELECT * FROM sync_outbox WHERE status IN ('pending','failed') ORDER BY created_at ASC, id ASC LIMIT ?",
    limit,
  );
  return rows.map(mapOutbox);
}

export async function listAllOutbox(): Promise<PendingOutboxItem[]> {
  const rows = await getDb().getAllAsync<OutboxRow>('SELECT * FROM sync_outbox ORDER BY created_at ASC, id ASC');
  return rows.map(mapOutbox);
}

export async function markOutboxAcknowledged(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = getDb();
  await db.withTransactionAsync(async () => {
    for (const id of ids) {
      await db.runAsync('DELETE FROM sync_outbox WHERE id = ?', id);
    }
  });
}

export async function markOutboxFailed(ids: readonly string[], error: string): Promise<void> {
  const db = getDb();
  await db.withTransactionAsync(async () => {
    for (const id of ids) {
      await db.runAsync(
        "UPDATE sync_outbox SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= 8 THEN 'failed' ELSE 'pending' END, error = ? WHERE id = ?",
        error.slice(0, 300),
        id,
      );
    }
  });
}

/** Reset transient failures so the next sync attempt retries them. */
export async function markFailedOutboxPending(): Promise<void> {
  await getDb().runAsync("UPDATE sync_outbox SET status = 'pending', error = NULL WHERE status = 'failed' AND attempts < 8");
}

export async function outboxStats(): Promise<{ pending: number; failed: number }> {
  const rows = await getDb().getAllAsync<{ status: string; n: number }>(
    'SELECT status, COUNT(*) AS n FROM sync_outbox GROUP BY status',
  );
  let pending = 0;
  let failed = 0;
  for (const r of rows) {
    if (r.status === 'failed') failed += r.n;
    if (r.status === 'pending') pending += r.n;
  }
  return { pending, failed };
}

/* ----------------------------- workouts ---------------------------- */

function mapWorkout(row: WorkoutRow): StoredWorkout {
  return {
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    status: row.status,
    notes: row.notes,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

export async function createWorkout(): Promise<StoredWorkout> {
  const now = nowIso();
  const workout: StoredWorkout = {
    id: newId('wkt'),
    startedAt: now,
    endedAt: null,
    status: 'ACTIVE',
    notes: null,
    revision: 1,
    updatedAt: now,
  };
  await getDb().runAsync(
    'INSERT INTO workouts (id, started_at, ended_at, status, notes, updated_at, revision) VALUES (?, ?, NULL, ?, NULL, ?, ?)',
    workout.id,
    workout.startedAt,
    workout.status,
    workout.updatedAt,
    workout.revision,
  );
  await enqueueOutbox('workout', workout.id, 'upsert', workout.revision, {
    id: workout.id,
    startedAt: workout.startedAt,
    endedAt: null,
    status: workout.status,
  });
  return workout;
}

export async function getActiveWorkout(): Promise<StoredWorkout | null> {
  const row = await getDb().getFirstAsync<WorkoutRow>(
    "SELECT * FROM workouts WHERE status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1",
  );
  return row ? mapWorkout(row) : null;
}

export async function getWorkout(id: string): Promise<StoredWorkout | null> {
  const row = await getDb().getFirstAsync<WorkoutRow>('SELECT * FROM workouts WHERE id = ?', id);
  return row ? mapWorkout(row) : null;
}

export async function finishWorkout(id: string, notes?: string | null): Promise<void> {
  const existing = await getWorkout(id);
  if (!existing) return;
  const revision = existing.revision + 1;
  const now = nowIso();
  const endedAt = now;
  const finalNotes = notes !== undefined ? notes : existing.notes;
  await getDb().runAsync(
    "UPDATE workouts SET ended_at = ?, status = 'COMPLETE', notes = ?, updated_at = ?, revision = ? WHERE id = ?",
    endedAt,
    finalNotes,
    now,
    revision,
    id,
  );
  await enqueueOutbox('workout', id, 'upsert', revision, {
    id,
    startedAt: existing.startedAt,
    endedAt,
    status: 'COMPLETE',
    notes: finalNotes ?? undefined,
  });
}

export async function abandonWorkout(id: string): Promise<void> {
  const existing = await getWorkout(id);
  if (!existing) return;
  const revision = existing.revision + 1;
  await getDb().runAsync(
    "UPDATE workouts SET ended_at = ?, status = 'DISCARDED', revision = ? WHERE id = ?",
    nowIso(),
    revision,
    id,
  );
  await enqueueOutbox('workout', id, 'delete', revision, { id });
}

export async function listWorkouts(limit = 100): Promise<StoredWorkout[]> {
  const rows = await getDb().getAllAsync<WorkoutRow>(
    'SELECT * FROM workouts ORDER BY started_at DESC LIMIT ?',
    limit,
  );
  return rows.map(mapWorkout);
}

export async function deleteWorkout(id: string): Promise<void> {
  const workout = await getWorkout(id);
  const sets = await listSetsForWorkout(id);
  const db = getDb();
  await db.withTransactionAsync(async () => {
    for (const s of sets) {
      const rev = s.revision + 1;
      await db.runAsync('DELETE FROM sets WHERE id = ?', s.id);
      await enqueueOutbox('set', s.id, 'delete', rev, { id: s.id });
    }
    const rev = (workout?.revision ?? 1) + 1;
    await db.runAsync('DELETE FROM workouts WHERE id = ?', id);
    await enqueueOutbox('workout', id, 'delete', rev, { id });
  });
}

/* --------------------------- calibrations -------------------------- */

export async function saveCalibration(calibration: Calibration): Promise<void> {
  await getDb().runAsync(
    `INSERT OR REPLACE INTO calibrations (id, exercise, source, side, orientation, roi_json, torso_length_px, baseline_json, anchor_json, quality_json, model_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    calibration.id,
    calibration.exercise,
    calibration.source,
    calibration.side,
    calibration.orientation,
    calibration.roi ? JSON.stringify(calibration.roi) : null,
    calibration.torsoLengthPx,
    JSON.stringify(calibration.baselineAngles),
    JSON.stringify(calibration.anchor),
    JSON.stringify(calibration.quality),
    calibration.modelVersion,
    calibration.createdAt,
  );
}

export async function getCalibration(id: string): Promise<StoredCalibration | null> {
  const row = await getDb().getFirstAsync<{
    id: string;
    exercise: Exercise;
    source: 'LIVE' | 'FILE';
    side: Side;
    orientation: 'LANDSCAPE_LEFT' | 'LANDSCAPE_RIGHT' | 'PORTRAIT';
    roi_json: string | null;
    torso_length_px: number;
    baseline_json: string;
    anchor_json: string;
    quality_json: string;
    model_version: string;
    created_at: string;
  }>('SELECT * FROM calibrations WHERE id = ?', id);
  if (!row) return null;
  return {
    id: row.id,
    exercise: row.exercise,
    source: row.source,
    side: row.side,
    orientation: row.orientation,
    roi: row.roi_json ? (JSON.parse(row.roi_json) as Calibration['roi']) : null,
    torsoLengthPx: row.torso_length_px,
    baselineAngles: JSON.parse(row.baseline_json) as Calibration['baselineAngles'],
    anchor: JSON.parse(row.anchor_json) as Calibration['anchor'],
    quality: JSON.parse(row.quality_json) as Calibration['quality'],
    modelVersion: row.model_version,
    createdAt: row.created_at,
  };
}

/* ------------------------------- sets ------------------------------- */

function mapSetRow(row: SetRow, reps: RepEvent[], observations: Observation[]): StoredSet {
  let effort: Effort | null = null;
  if (row.effort_type === 'RPE' || row.effort_type === 'RIR') {
    const parsed = effortSchema.safeParse({ type: row.effort_type, value: row.effort_value ?? 0 });
    effort = parsed.success ? parsed.data : null;
  } else if (row.effort_type === 'SKIPPED' || row.effort_type === 'UNSURE') {
    effort = { type: row.effort_type };
  }
  return {
    id: row.id,
    workoutId: row.workout_id,
    exercise: row.exercise,
    mode: row.mode,
    setType: row.set_type,
    setOrder: row.set_order,
    loadKg: row.canonical_load_kg,
    enteredLoad: row.entered_load,
    enteredUnit: row.entered_unit,
    targetReps: row.target_reps,
    detectedReps: row.detected_reps,
    confirmedReps: row.confirmed_reps,
    effort,
    painReported: Boolean(row.pain_reported),
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    coverage: row.coverage,
    reps,
    observations,
    notes: row.notes,
    interrupted: Boolean(row.interrupted),
    effortConflicted: Boolean(row.effort_conflicted),
    comfortable: row.comfortable === null ? null : Boolean(row.comfortable),
    failedRepReported: Boolean(row.failed_rep_reported),
    calibrationId: row.calibration_id,
    analysisVersion: row.analysis_version,
    sourceUri: row.source_uri,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

function mapRep(row: RepRow): RepEvent {
  return {
    id: row.id,
    setId: row.set_id,
    index: row.rep_index,
    exercise: row.exercise,
    startMs: row.start_ms,
    ...(row.turn_ms !== null ? { turnMs: row.turn_ms } : {}),
    completionMs: row.completion_ms,
    ...(row.end_ms !== null ? { endMs: row.end_ms } : {}),
    phaseDurationsMs: JSON.parse(row.phase_durations_json) as RepEvent['phaseDurationsMs'],
    metrics: JSON.parse(row.metrics_json) as RepEvent['metrics'],
    coverage: JSON.parse(row.coverage_json) as RepEvent['coverage'],
    partial: Boolean(row.partial),
    reviewRequired: Boolean(row.review_required),
    ruleVersion: row.rule_version,
    modelVersion: row.model_version,
  };
}

function mapObservation(row: ObservationRow): Observation {
  return {
    id: row.id,
    setId: row.set_id,
    ...(row.rep_id ? { repId: row.rep_id } : {}),
    code: row.code,
    startMs: row.start_ms,
    endMs: row.end_ms,
    metricIds: JSON.parse(row.metric_ids_json) as string[],
    evidence: JSON.parse(row.evidence_json) as Observation['evidence'],
    coverage: row.coverage,
    state: row.state,
    ...(row.allowed_live_cue_id ? { allowedLiveCueId: row.allowed_live_cue_id } : {}),
    explanation: row.explanation,
  };
}

async function loadReps(setId: string): Promise<RepEvent[]> {
  const rows = await getDb().getAllAsync<RepRow>('SELECT * FROM reps WHERE set_id = ? ORDER BY rep_index ASC', setId);
  return rows.map(mapRep);
}

async function loadObservations(setId: string): Promise<Observation[]> {
  const rows = await getDb().getAllAsync<ObservationRow>(
    'SELECT * FROM observations WHERE set_id = ? ORDER BY start_ms ASC, id ASC',
    setId,
  );
  return rows.map(mapObservation);
}

function setPayload(set: StoredSet): Record<string, unknown> {
  return {
    id: set.id,
    workoutId: set.workoutId,
    exercise: set.exercise,
    mode: set.mode,
    setType: set.setType,
    setOrder: set.setOrder,
    loadKg: set.loadKg,
    targetReps: set.targetReps,
    detectedReps: set.detectedReps,
    confirmedReps: set.confirmedReps,
    effort: set.effort,
    painReported: set.painReported,
    status: set.status,
    startedAt: set.startedAt,
    endedAt: set.endedAt,
    coverage: set.coverage,
    interrupted: set.interrupted,
    analysisVersion: set.analysisVersion,
    updatedAt: set.updatedAt,
  };
}

/**
 * Inserts or replaces a set together with its reps and observations in one
 * transaction. Rep-level evidence is never modified by human count edits;
 * confirmed reps and detected reps remain separate columns.
 */
export async function saveSet(set: StoredSet, options: { sync?: boolean } = {}): Promise<void> {
  const db = getDb();
  const sync = options.sync !== false;
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO sets (
         id, workout_id, exercise, mode, set_order, set_type, entered_load, entered_unit, canonical_load_kg,
         target_reps, detected_reps, confirmed_reps, effort_type, effort_value, effort_conflicted, comfortable,
         pain_reported, failed_rep_reported, status, started_at, ended_at, calibration_id, analysis_version,
         coverage, notes, interrupted, source_uri, updated_at, revision
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         workout_id = excluded.workout_id, exercise = excluded.exercise, mode = excluded.mode,
         set_order = excluded.set_order, set_type = excluded.set_type, entered_load = excluded.entered_load,
         entered_unit = excluded.entered_unit, canonical_load_kg = excluded.canonical_load_kg,
         target_reps = excluded.target_reps, detected_reps = excluded.detected_reps,
         confirmed_reps = excluded.confirmed_reps, effort_type = excluded.effort_type,
         effort_value = excluded.effort_value, effort_conflicted = excluded.effort_conflicted,
         comfortable = excluded.comfortable, pain_reported = excluded.pain_reported,
         failed_rep_reported = excluded.failed_rep_reported, status = excluded.status,
         started_at = excluded.started_at, ended_at = excluded.ended_at,
         calibration_id = excluded.calibration_id, analysis_version = excluded.analysis_version,
         coverage = excluded.coverage, notes = excluded.notes, interrupted = excluded.interrupted,
         source_uri = excluded.source_uri, updated_at = excluded.updated_at, revision = excluded.revision`,
      set.id,
      set.workoutId,
      set.exercise,
      set.mode,
      set.setOrder,
      set.setType,
      set.enteredLoad,
      set.enteredUnit,
      set.loadKg,
      set.targetReps,
      set.detectedReps,
      set.confirmedReps,
      set.effort ? set.effort.type : null,
      set.effort && (set.effort.type === 'RPE' || set.effort.type === 'RIR') ? set.effort.value : null,
      set.effortConflicted ? 1 : 0,
      set.comfortable === null ? null : set.comfortable ? 1 : 0,
      set.painReported ? 1 : 0,
      set.failedRepReported ? 1 : 0,
      set.status,
      set.startedAt,
      set.endedAt,
      set.calibrationId,
      set.analysisVersion,
      set.coverage,
      set.notes,
      set.interrupted ? 1 : 0,
      set.sourceUri,
      set.updatedAt,
      set.revision,
    );

    await db.runAsync('DELETE FROM reps WHERE set_id = ?', set.id);
    for (const rep of set.reps) {
      await db.runAsync(
        `INSERT INTO reps (id, set_id, rep_index, exercise, start_ms, turn_ms, completion_ms, end_ms,
           phase_durations_json, metrics_json, coverage_json, partial, review_required, rule_version, model_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rep.id,
        set.id,
        rep.index,
        rep.exercise,
        rep.startMs,
        rep.turnMs ?? null,
        rep.completionMs,
        rep.endMs ?? null,
        JSON.stringify(rep.phaseDurationsMs),
        JSON.stringify(rep.metrics),
        JSON.stringify(rep.coverage),
        rep.partial ? 1 : 0,
        rep.reviewRequired ? 1 : 0,
        rep.ruleVersion,
        rep.modelVersion,
      );
    }

    await db.runAsync('DELETE FROM observations WHERE set_id = ?', set.id);
    const modelVersion = set.reps[0]?.modelVersion ?? MODEL_VERSION;
    for (const obs of set.observations) {
      await db.runAsync(
        `INSERT INTO observations (id, set_id, rep_id, code, start_ms, end_ms, metric_ids_json, evidence_json,
           coverage, state, allowed_live_cue_id, explanation, rule_version, model_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        obs.id,
        set.id,
        obs.repId ?? null,
        obs.code,
        obs.startMs,
        obs.endMs,
        JSON.stringify(obs.metricIds),
        JSON.stringify(obs.evidence),
        obs.coverage,
        obs.state,
        obs.allowedLiveCueId ?? null,
        obs.explanation,
        RULES_VERSION,
        modelVersion,
      );
      if (sync) {
        await db.runAsync(
          `INSERT OR REPLACE INTO sync_outbox (id, entity_type, entity_id, operation, revision, payload_json, idempotency_key, attempts, status, error, created_at)
           VALUES (?, 'observation', ?, 'upsert', ?, ?, ?, 0, 'pending', NULL, ?)`,
          newId('obx'),
          obs.id,
          set.revision,
          JSON.stringify({
            id: obs.id,
            setId: set.id,
            code: obs.code,
            state: obs.state,
            coverage: obs.coverage,
            explanation: obs.explanation,
          }),
          idempotencyFor('observation', obs.id, set.revision, 'upsert'),
          nowIso(),
        );
      }
    }
    if (sync) {
      await db.runAsync(
        "DELETE FROM sync_outbox WHERE entity_type = 'set' AND entity_id = ? AND operation = 'upsert' AND status = 'pending' AND revision <= ?",
        set.id,
        set.revision,
      );
      await db.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (id, entity_type, entity_id, operation, revision, payload_json, idempotency_key, attempts, status, error, created_at)
         VALUES (?, 'set', ?, 'upsert', ?, ?, ?, 0, 'pending', NULL, ?)`,
        newId('obx'),
        set.id,
        set.revision,
        JSON.stringify(setPayload(set)),
        idempotencyFor('set', set.id, set.revision, 'upsert'),
        nowIso(),
      );
    }
  });
}

export async function getSet(id: string): Promise<StoredSet | null> {
  const row = await getDb().getFirstAsync<SetRow>('SELECT * FROM sets WHERE id = ?', id);
  if (!row) return null;
  const [reps, observations] = await Promise.all([loadReps(id), loadObservations(id)]);
  return mapSetRow(row, reps, observations);
}

export async function listRecentSets(limit = 50): Promise<StoredSet[]> {
  const rows = await getDb().getAllAsync<SetRow>(
    "SELECT * FROM sets WHERE status IN ('COMPLETE','INTERRUPTED') ORDER BY started_at DESC, set_order DESC LIMIT ?",
    limit,
  );
  return attachChildren(rows);
}

export async function listSetsForWorkout(workoutId: string): Promise<StoredSet[]> {
  const rows = await getDb().getAllAsync<SetRow>(
    'SELECT * FROM sets WHERE workout_id = ? ORDER BY set_order ASC, started_at ASC',
    workoutId,
  );
  return attachChildren(rows);
}

async function attachChildren(rows: SetRow[]): Promise<StoredSet[]> {
  const out: StoredSet[] = [];
  for (const row of rows) {
    const [reps, observations] = await Promise.all([loadReps(row.id), loadObservations(row.id)]);
    out.push(mapSetRow(row, reps, observations));
  }
  return out;
}

export async function deleteSet(id: string): Promise<void> {
  const set = await getSet(id);
  if (!set) return;
  await getDb().runAsync('DELETE FROM sets WHERE id = ?', id);
  await enqueueOutbox('set', id, 'delete', set.revision + 1, { id });
}

export async function getRecentConfirmedSet(exercise: Exercise): Promise<StoredSet | null> {
  const row = await getDb().getFirstAsync<SetRow>(
    `SELECT * FROM sets WHERE exercise = ? AND confirmed_reps IS NOT NULL AND status IN ('COMPLETE','INTERRUPTED')
     ORDER BY ended_at DESC, started_at DESC LIMIT 1`,
    exercise,
  );
  if (!row) return null;
  const [reps, observations] = await Promise.all([loadReps(row.id), loadObservations(row.id)]);
  return mapSetRow(row, reps, observations);
}

export async function countSetsForExercise(exercise: Exercise): Promise<number> {
  const row = await getDb().getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM sets WHERE exercise = ?',
    exercise,
  );
  return row?.n ?? 0;
}

/** Prior comparable work sets for the next-session proposal, newest first. */
export async function listPriorWorkSets(exercise: Exercise, excludeSetId: string): Promise<StoredSet[]> {
  const rows = await getDb().getAllAsync<SetRow>(
    `SELECT * FROM sets WHERE exercise = ? AND id != ? AND status = 'COMPLETE' AND confirmed_reps IS NOT NULL
     ORDER BY started_at DESC LIMIT 20`,
    exercise,
    excludeSetId,
  );
  return attachChildren(rows);
}

/* ------------------------------ media ------------------------------ */

function mapMedia(row: MediaRow): StoredMedia {
  return {
    id: row.id,
    setId: row.set_id,
    relativePath: row.private_relative_path,
    mime: row.mime,
    durationMs: row.duration_ms,
    trimStartMs: row.trim_start_ms,
    trimEndMs: row.trim_end_ms,
    byteSize: row.byte_size,
    sha256: row.sha256,
    retained: Boolean(row.retained),
    syncStatus: row.sync_status,
    remoteDeleted: Boolean(row.remote_deleted),
    createdAt: row.created_at,
  };
}

export async function saveMedia(media: StoredMedia): Promise<void> {
  await getDb().runAsync(
    `INSERT INTO media (id, set_id, private_relative_path, mime, duration_ms, trim_start_ms, trim_end_ms, byte_size, sha256, retained, sync_status, remote_deleted, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       private_relative_path = excluded.private_relative_path, mime = excluded.mime, duration_ms = excluded.duration_ms,
       trim_start_ms = excluded.trim_start_ms, trim_end_ms = excluded.trim_end_ms, byte_size = excluded.byte_size,
       sha256 = excluded.sha256, retained = excluded.retained, sync_status = excluded.sync_status,
       remote_deleted = excluded.remote_deleted`,
    media.id,
    media.setId,
    media.relativePath,
    media.mime,
    media.durationMs,
    media.trimStartMs,
    media.trimEndMs,
    media.byteSize,
    media.sha256,
    media.retained ? 1 : 0,
    media.syncStatus,
    media.remoteDeleted ? 1 : 0,
    media.createdAt,
  );
}

export async function getMediaForSet(setId: string): Promise<StoredMedia[]> {
  const rows = await getDb().getAllAsync<MediaRow>('SELECT * FROM media WHERE set_id = ? ORDER BY created_at DESC', setId);
  return rows.map(mapMedia);
}

export async function getMedia(id: string): Promise<StoredMedia | null> {
  const row = await getDb().getFirstAsync<MediaRow>('SELECT * FROM media WHERE id = ?', id);
  return row ? mapMedia(row) : null;
}

export async function listAllMedia(): Promise<StoredMedia[]> {
  const rows = await getDb().getAllAsync<MediaRow>('SELECT * FROM media ORDER BY created_at DESC');
  return rows.map(mapMedia);
}

export async function updateMediaSyncStatus(
  id: string,
  syncStatus: StoredMedia['syncStatus'],
  remoteDeleted?: boolean,
): Promise<void> {
  if (remoteDeleted === undefined) {
    await getDb().runAsync('UPDATE media SET sync_status = ? WHERE id = ?', syncStatus, id);
  } else {
    await getDb().runAsync(
      'UPDATE media SET sync_status = ?, remote_deleted = ? WHERE id = ?',
      syncStatus,
      remoteDeleted ? 1 : 0,
      id,
    );
  }
}

export async function deleteMediaRow(id: string): Promise<void> {
  await getDb().runAsync('DELETE FROM media WHERE id = ?', id);
}

/* ---------------------------- proposals ---------------------------- */

function mapProposal(row: ProposalRow): StoredProposal {
  return {
    id: row.id,
    setId: row.set_id,
    scope: row.scope,
    proposedLoadKg: row.proposed_load_kg,
    proposedReps: row.proposed_reps,
    reasonCode: row.reason_code,
    explanation: row.explanation,
    policyVersion: row.policy_version,
    state: row.state,
    acceptedLoadKg: row.accepted_load_kg,
    acceptedReps: row.accepted_reps,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function saveProposal(proposal: StoredProposal): Promise<void> {
  await getDb().runAsync(
    `INSERT INTO proposals (id, set_id, scope, proposed_load_kg, proposed_reps, reason_code, explanation, policy_version, state, accepted_load_kg, accepted_reps, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET state = excluded.state, accepted_load_kg = excluded.accepted_load_kg,
       accepted_reps = excluded.accepted_reps, updated_at = excluded.updated_at`,
    proposal.id,
    proposal.setId,
    proposal.scope,
    proposal.proposedLoadKg,
    proposal.proposedReps,
    proposal.reasonCode,
    proposal.explanation,
    proposal.policyVersion,
    proposal.state,
    proposal.acceptedLoadKg,
    proposal.acceptedReps,
    proposal.createdAt,
    proposal.updatedAt,
  );
  await enqueueOutbox('proposal', proposal.id, 'upsert', 1, {
    id: proposal.id,
    setId: proposal.setId,
    scope: proposal.scope,
    proposedLoadKg: proposal.proposedLoadKg,
    proposedReps: proposal.proposedReps,
    reasonCode: proposal.reasonCode,
    state: proposal.state,
    acceptedLoadKg: proposal.acceptedLoadKg,
    acceptedReps: proposal.acceptedReps,
    policyVersion: proposal.policyVersion,
  });
}

export async function getProposal(id: string): Promise<StoredProposal | null> {
  const row = await getDb().getFirstAsync<ProposalRow>('SELECT * FROM proposals WHERE id = ?', id);
  return row ? mapProposal(row) : null;
}

export async function listProposalsForSet(setId: string): Promise<StoredProposal[]> {
  const rows = await getDb().getAllAsync<ProposalRow>(
    'SELECT * FROM proposals WHERE set_id = ? ORDER BY created_at DESC',
    setId,
  );
  return rows.map(mapProposal);
}

/* -------------------------- coach messages ------------------------- */

export async function addCoachMessage(message: StoredCoachMessage): Promise<void> {
  await getDb().runAsync(
    `INSERT INTO coach_messages (id, set_id, role, content, provider, observation_ids_json, limitation, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    message.id,
    message.setId,
    message.role,
    message.content,
    message.provider,
    JSON.stringify(message.observationIds),
    message.limitation,
    message.createdAt,
  );
}

export async function listCoachMessages(setId: string): Promise<StoredCoachMessage[]> {
  const rows = await getDb().getAllAsync<CoachMessageRow>(
    'SELECT * FROM coach_messages WHERE set_id = ? ORDER BY created_at ASC',
    setId,
  );
  return rows.map((row) => ({
    id: row.id,
    setId: row.set_id,
    role: row.role,
    content: row.content,
    provider: row.provider,
    observationIds: row.observation_ids_json ? (JSON.parse(row.observation_ids_json) as string[]) : [],
    limitation: row.limitation,
    createdAt: row.created_at,
  }));
}

export async function clearCoachMessages(setId: string): Promise<void> {
  await getDb().runAsync('DELETE FROM coach_messages WHERE set_id = ?', setId);
}

/* ----------------------------- sync conflicts ---------------------- */

export type SyncConflict = {
  id: string;
  entityType: string;
  entityId: string;
  serverRevision: number;
  clientRevision: number;
  localPayload: Record<string, unknown>;
  detectedAt: string;
};

export async function recordSyncConflict(conflict: Omit<SyncConflict, 'id' | 'detectedAt'>): Promise<void> {
  await getDb().runAsync(
    `INSERT INTO sync_conflicts (id, entity_type, entity_id, server_revision, client_revision, local_json, detected_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    newId('cfl'),
    conflict.entityType,
    conflict.entityId,
    conflict.serverRevision,
    conflict.clientRevision,
    JSON.stringify(conflict.localPayload),
    nowIso(),
  );
}

export async function listSyncConflicts(): Promise<SyncConflict[]> {
  const rows = await getDb().getAllAsync<{
    id: string;
    entity_type: string;
    entity_id: string;
    server_revision: number;
    client_revision: number;
    local_json: string;
    detected_at: string;
  }>('SELECT * FROM sync_conflicts ORDER BY detected_at DESC');
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    serverRevision: r.server_revision,
    clientRevision: r.client_revision,
    localPayload: JSON.parse(r.local_json) as Record<string, unknown>,
    detectedAt: r.detected_at,
  }));
}

export async function resolveSyncConflict(id: string, choice: 'keep-local' | 'keep-server'): Promise<void> {
  const db = getDb();
  const row = await db.getFirstAsync<{
    entity_type: string;
    entity_id: string;
    server_revision: number;
    local_json: string;
  }>('SELECT entity_type, entity_id, server_revision, local_json FROM sync_conflicts WHERE id = ?', id);
  if (!row) return;
  if (choice === 'keep-local') {
    // Requeue the local copy as a newer revision so the server accepts it explicitly.
    const local = JSON.parse(row.local_json) as Record<string, unknown>;
    const newRevision = row.server_revision + 1;
    if (['workout', 'set', 'observation', 'proposal', 'media_meta'].includes(row.entity_type)) {
      await enqueueOutbox(
        row.entity_type as OutboxRow['entity_type'],
        row.entity_id,
        'upsert',
        newRevision,
        local,
      );
    }
  }
  await db.runAsync('DELETE FROM sync_conflicts WHERE id = ?', id);
}

/* ------------------------------ coach context ---------------------- */

export function buildCoachContext(
  set: StoredSet,
  proposal: StoredProposal | null,
  recentWorkSets: StoredSet[],
): CoachContext {
  const context = {
    exercise: set.exercise,
    loadKg: Math.min(500, Math.max(0, set.loadKg)),
    targetReps: Math.min(30, Math.max(1, set.targetReps)),
    confirmedReps: Math.min(30, Math.max(0, set.confirmedReps ?? set.detectedReps)),
    effort: set.effort,
    coverage: Math.min(1, Math.max(0, set.coverage)),
    observations: set.observations.slice(0, 20).map((o) => ({
      id: o.id,
      code: o.code,
      explanation: o.explanation,
      coverage: Math.min(1, Math.max(0, o.coverage)),
    })),
    progression: proposal
      ? {
          reasonCode: proposal.reasonCode,
          explanation: proposal.explanation,
          proposedLoadKg: proposal.proposedLoadKg,
          proposedReps: proposal.proposedReps,
        }
      : null,
    recentWorkSets: recentWorkSets.slice(0, 6).map((s) => ({
      exercise: s.exercise,
      loadKg: s.loadKg,
      confirmedReps: s.confirmedReps ?? 0,
      targetReps: s.targetReps,
      effort: s.effort,
    })),
  };
  return coachContextSchema.parse(context);
}

/* ------------------------------ deletion --------------------------- */

export async function deleteAllData(): Promise<void> {
  const db = getDb();
  await db.withTransactionAsync(async () => {
    for (const table of [
      'coach_messages',
      'proposals',
      'observations',
      'reps',
      'media',
      'sets',
      'calibrations',
      'workouts',
      'sync_outbox',
      'sync_conflicts',
      'sync_state',
    ]) {
      await db.runAsync(`DELETE FROM ${table}`);
    }
    await db.runAsync(
      `UPDATE profile SET consent_version = NULL, consent_at = NULL, sync_enabled = 0, video_sync_enabled = 0,
         ai_consent = 0, external_voice_consent = 0, api_base_url = '', updated_at = ? WHERE id = ?`,
      nowIso(),
      LOCAL_PROFILE_ID,
    );
  });
}

export const PROVENANCE = {
  schemaVersion: SCHEMA_VERSION,
  modelVersion: MODEL_VERSION,
  rulesVersion: RULES_VERSION,
  policyVersion: POLICY_VERSION,
} as const;
