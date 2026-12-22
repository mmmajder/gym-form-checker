import type { Exercise, PoseSource } from '@asc/contracts';

/**
 * Local SQLite migrations. Applied transactionally at startup, versioned in
 * schema_migrations. Never rely on raw paths from untrusted input.
 */
export const MIGRATIONS: ReadonlyArray<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profile (
        id TEXT PRIMARY KEY NOT NULL,
        units TEXT NOT NULL DEFAULT 'kg' CHECK (units IN ('kg','lb')),
        experience TEXT,
        default_rest_seconds INTEGER NOT NULL DEFAULT 120,
        load_increment_kg REAL NOT NULL DEFAULT 2.5,
        max_load_kg REAL,
        consent_version TEXT,
        consent_at TEXT,
        camera_side TEXT NOT NULL DEFAULT 'RIGHT',
        auto_start INTEGER NOT NULL DEFAULT 0,
        voice_enabled INTEGER NOT NULL DEFAULT 0,
        haptics_enabled INTEGER NOT NULL DEFAULT 1,
        video_retention INTEGER NOT NULL DEFAULT 0,
        video_retention_days INTEGER,
        sync_enabled INTEGER NOT NULL DEFAULT 0,
        video_sync_enabled INTEGER NOT NULL DEFAULT 0,
        ai_consent INTEGER NOT NULL DEFAULT 0,
        external_voice_consent INTEGER NOT NULL DEFAULT 0,
        api_base_url TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workouts (
        id TEXT PRIMARY KEY NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        status TEXT NOT NULL CHECK (status IN ('ACTIVE','COMPLETE','DISCARDED')),
        notes TEXT,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_workouts_started ON workouts(started_at);

      CREATE TABLE IF NOT EXISTS calibrations (
        id TEXT PRIMARY KEY NOT NULL,
        exercise TEXT NOT NULL,
        source TEXT NOT NULL,
        side TEXT NOT NULL,
        orientation TEXT NOT NULL,
        roi_json TEXT,
        torso_length_px REAL NOT NULL,
        baseline_json TEXT NOT NULL,
        anchor_json TEXT NOT NULL,
        quality_json TEXT NOT NULL,
        model_version TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sets (
        id TEXT PRIMARY KEY NOT NULL,
        workout_id TEXT REFERENCES workouts(id) ON DELETE SET NULL,
        exercise TEXT NOT NULL,
        mode TEXT NOT NULL,
        set_order INTEGER NOT NULL,
        set_type TEXT NOT NULL DEFAULT 'WORK',
        entered_load REAL,
        entered_unit TEXT,
        canonical_load_kg REAL NOT NULL,
        target_reps INTEGER NOT NULL,
        detected_reps INTEGER NOT NULL DEFAULT 0,
        confirmed_reps INTEGER,
        effort_type TEXT,
        effort_value REAL,
        effort_conflicted INTEGER NOT NULL DEFAULT 0,
        comfortable INTEGER,
        pain_reported INTEGER NOT NULL DEFAULT 0,
        failed_rep_reported INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        calibration_id TEXT REFERENCES calibrations(id) ON DELETE SET NULL,
        analysis_version TEXT,
        coverage REAL NOT NULL DEFAULT 0,
        notes TEXT,
        interrupted INTEGER NOT NULL DEFAULT 0,
        source_uri TEXT,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_sets_workout ON sets(workout_id, set_order);
      CREATE INDEX IF NOT EXISTS idx_sets_exercise_started ON sets(exercise, started_at);
      CREATE INDEX IF NOT EXISTS idx_sets_started ON sets(started_at);
      CREATE INDEX IF NOT EXISTS idx_sets_status ON sets(status);

      CREATE TABLE IF NOT EXISTS reps (
        id TEXT PRIMARY KEY NOT NULL,
        set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
        rep_index INTEGER NOT NULL,
        exercise TEXT NOT NULL,
        start_ms REAL NOT NULL,
        turn_ms REAL,
        completion_ms REAL NOT NULL,
        end_ms REAL,
        phase_durations_json TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        coverage_json TEXT NOT NULL,
        partial INTEGER NOT NULL DEFAULT 0,
        review_required INTEGER NOT NULL DEFAULT 0,
        rule_version TEXT NOT NULL,
        model_version TEXT NOT NULL,
        UNIQUE(set_id, rep_index)
      );
      CREATE INDEX IF NOT EXISTS idx_reps_set ON reps(set_id, rep_index);

      CREATE TABLE IF NOT EXISTS observations (
        id TEXT PRIMARY KEY NOT NULL,
        set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
        rep_id TEXT,
        code TEXT NOT NULL,
        start_ms REAL NOT NULL,
        end_ms REAL NOT NULL,
        metric_ids_json TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        coverage REAL NOT NULL,
        state TEXT NOT NULL,
        allowed_live_cue_id TEXT,
        explanation TEXT NOT NULL,
        rule_version TEXT NOT NULL,
        model_version TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_observations_set ON observations(set_id);

      CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY NOT NULL,
        set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
        private_relative_path TEXT NOT NULL,
        mime TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        trim_start_ms INTEGER NOT NULL DEFAULT 0,
        trim_end_ms INTEGER,
        byte_size INTEGER NOT NULL,
        sha256 TEXT,
        retained INTEGER NOT NULL DEFAULT 1,
        sync_status TEXT NOT NULL DEFAULT 'LOCAL_ONLY',
        remote_deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_set ON media(set_id);

      CREATE TABLE IF NOT EXISTS proposals (
        id TEXT PRIMARY KEY NOT NULL,
        set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
        scope TEXT NOT NULL,
        proposed_load_kg REAL,
        proposed_reps INTEGER,
        reason_code TEXT NOT NULL,
        explanation TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'PROPOSED',
        accepted_load_kg REAL,
        accepted_reps INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_proposals_set ON proposals(set_id);

      CREATE TABLE IF NOT EXISTS coach_messages (
        id TEXT PRIMARY KEY NOT NULL,
        set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        provider TEXT,
        observation_ids_json TEXT,
        limitation TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_coach_messages_set ON coach_messages(set_id);

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending ON sync_outbox(status, created_at);

      CREATE TABLE IF NOT EXISTS sync_conflicts (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        server_revision INTEGER NOT NULL,
        client_revision INTEGER NOT NULL,
        local_json TEXT NOT NULL,
        detected_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_state (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
    `,
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export type ProfileRow = {
  id: string;
  units: 'kg' | 'lb';
  experience: string | null;
  default_rest_seconds: number;
  load_increment_kg: number;
  max_load_kg: number | null;
  consent_version: string | null;
  consent_at: string | null;
  camera_side: 'LEFT' | 'RIGHT';
  auto_start: number;
  voice_enabled: number;
  haptics_enabled: number;
  video_retention: number;
  video_retention_days: number | null;
  sync_enabled: number;
  video_sync_enabled: number;
  ai_consent: number;
  external_voice_consent: number;
  api_base_url: string;
  updated_at: string;
};

export type WorkoutRow = {
  id: string;
  started_at: string;
  ended_at: string | null;
  status: 'ACTIVE' | 'COMPLETE' | 'DISCARDED';
  notes: string | null;
  updated_at: string;
  revision: number;
};

export type SetRow = {
  id: string;
  workout_id: string | null;
  exercise: Exercise;
  mode: 'LIVE' | 'IMPORTED' | 'MANUAL';
  set_order: number;
  set_type: 'WARMUP' | 'WORK';
  entered_load: number | null;
  entered_unit: 'kg' | 'lb' | null;
  canonical_load_kg: number;
  target_reps: number;
  detected_reps: number;
  confirmed_reps: number | null;
  effort_type: 'RPE' | 'RIR' | 'SKIPPED' | 'UNSURE' | null;
  effort_value: number | null;
  effort_conflicted: number;
  comfortable: number | null;
  pain_reported: number;
  failed_rep_reported: number;
  status: 'DRAFT' | 'COMPLETE' | 'INTERRUPTED' | 'DISCARDED';
  started_at: string;
  ended_at: string | null;
  calibration_id: string | null;
  analysis_version: string | null;
  coverage: number;
  notes: string | null;
  interrupted: number;
  source_uri: string | null;
  updated_at: string;
  revision: number;
};

export type RepRow = {
  id: string;
  set_id: string;
  rep_index: number;
  exercise: Exercise;
  start_ms: number;
  turn_ms: number | null;
  completion_ms: number;
  end_ms: number | null;
  phase_durations_json: string;
  metrics_json: string;
  coverage_json: string;
  partial: number;
  review_required: number;
  rule_version: string;
  model_version: string;
};

export type ObservationRow = {
  id: string;
  set_id: string;
  rep_id: string | null;
  code: string;
  start_ms: number;
  end_ms: number;
  metric_ids_json: string;
  evidence_json: string;
  coverage: number;
  state: 'OBSERVED' | 'LIMITED' | 'NOT_ASSESSED';
  allowed_live_cue_id: string | null;
  explanation: string;
  rule_version: string;
  model_version: string;
};

export type MediaRow = {
  id: string;
  set_id: string;
  private_relative_path: string;
  mime: 'video/mp4' | 'video/quicktime';
  duration_ms: number;
  trim_start_ms: number;
  trim_end_ms: number | null;
  byte_size: number;
  sha256: string | null;
  retained: number;
  sync_status: 'LOCAL_ONLY' | 'PENDING' | 'UPLOADED' | 'FAILED' | 'DELETED';
  remote_deleted: number;
  created_at: string;
};

export type ProposalRow = {
  id: string;
  set_id: string;
  scope: 'NEXT_SET' | 'NEXT_SESSION';
  proposed_load_kg: number | null;
  proposed_reps: number | null;
  reason_code: string;
  explanation: string;
  policy_version: string;
  state: 'PROPOSED' | 'ACCEPTED' | 'EDITED' | 'DISMISSED';
  accepted_load_kg: number | null;
  accepted_reps: number | null;
  created_at: string;
  updated_at: string;
};

export type CoachMessageRow = {
  id: string;
  set_id: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string | null;
  observation_ids_json: string | null;
  limitation: string | null;
  created_at: string;
};

export type OutboxRow = {
  id: string;
  entity_type: 'workout' | 'set' | 'observation' | 'proposal' | 'media_meta';
  entity_id: string;
  operation: 'upsert' | 'delete';
  revision: number;
  payload_json: string;
  idempotency_key: string;
  attempts: number;
  status: 'pending' | 'failed' | 'acked';
  error: string | null;
  created_at: string;
};

export type PoseMeta = { source: PoseSource };
