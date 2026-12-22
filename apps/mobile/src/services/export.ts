import type { Effort, Exercise, SetMode, SetType, Unit } from '@asc/contracts';
import { EXERCISE_LABELS } from '@asc/contracts';

/**
 * Pure export builders (no native modules, no database). The Settings screen
 * reads rows from SQLite, calls these builders, writes the text to a cache file
 * and hands it to the OS share sheet only after explicit confirmation.
 */

export type ExportRep = {
  index: number;
  startMs: number;
  completionMs: number;
  partial: boolean;
  reviewRequired: boolean;
  coverage: Record<string, number>;
};

export type ExportObservation = {
  code: string;
  state: 'OBSERVED' | 'LIMITED' | 'NOT_ASSESSED';
  coverage: number;
  explanation: string;
  startMs: number;
  endMs: number;
};

export type ExportSet = {
  id: string;
  workoutId: string | null;
  exercise: Exercise;
  mode: SetMode;
  setType: SetType;
  setOrder: number;
  loadKg: number;
  enteredLoad: number | null;
  enteredUnit: Unit | null;
  targetReps: number;
  detectedReps: number;
  confirmedReps: number | null;
  effort: Effort | null;
  painReported: boolean;
  status: 'DRAFT' | 'COMPLETE' | 'INTERRUPTED' | 'DISCARDED';
  startedAt: string;
  endedAt: string | null;
  coverage: number;
  interrupted: boolean;
  notes: string | null;
  revision: number;
  reps: ExportRep[];
  observations: ExportObservation[];
};

export type ExportWorkout = {
  id: string;
  startedAt: string;
  endedAt: string | null;
  status: 'ACTIVE' | 'COMPLETE' | 'DISCARDED';
  notes: string | null;
  revision: number;
};

export type ExportProposal = {
  id: string;
  setId: string;
  scope: 'NEXT_SET' | 'NEXT_SESSION';
  proposedLoadKg: number | null;
  proposedReps: number | null;
  reasonCode: string;
  explanation: string;
  policyVersion: string;
  state: 'PROPOSED' | 'ACCEPTED' | 'EDITED' | 'DISMISSED';
  acceptedLoadKg: number | null;
  acceptedReps: number | null;
  createdAt: string;
};

export type ExportMedia = {
  id: string;
  setId: string;
  mime: 'video/mp4' | 'video/quicktime';
  durationMs: number;
  byteSize: number;
  sha256: string | null;
  retained: boolean;
  syncStatus: string;
  createdAt: string;
};

export type ExportProvenance = {
  exportedAt: string;
  appVersion: string;
  schemaVersion: number;
  modelVersion: string;
  rulesVersion: string;
  policyVersion: string;
  configVersion: string;
  notice: string;
};

function csvEscape(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function effortColumns(effort: Effort | null): { type: string; value: string } {
  if (!effort) return { type: '', value: '' };
  switch (effort.type) {
    case 'RPE':
      return { type: 'RPE', value: String(effort.value) };
    case 'RIR':
      return { type: 'RIR', value: String(effort.value) };
    case 'SKIPPED':
      return { type: 'SKIPPED', value: '' };
    case 'UNSURE':
      return { type: 'UNSURE', value: '' };
  }
}

export const CSV_COLUMNS = [
  'workout_id',
  'workout_started_at',
  'set_id',
  'exercise',
  'mode',
  'set_type',
  'set_order',
  'set_started_at',
  'set_ended_at',
  'set_status',
  'entered_load',
  'entered_unit',
  'load_kg',
  'target_reps',
  'detected_reps',
  'confirmed_reps',
  'correction_delta',
  'effort_type',
  'effort_value',
  'pain_reported',
  'coverage',
  'interrupted',
  'observation_codes',
  'notes',
] as const;

/**
 * CSV of confirmed set history. Draft/discarded sets are excluded; corrected
 * counts remain separate from the automatic detection (`correction_delta`).
 */
export function buildCsvExport(workouts: readonly ExportWorkout[], sets: readonly ExportSet[]): string {
  const workoutById = new Map(workouts.map((w) => [w.id, w]));
  const included = sets
    .filter((s) => s.status === 'COMPLETE' || s.status === 'INTERRUPTED')
    .filter((s) => s.confirmedReps !== null)
    .slice()
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const set of included) {
    const workout = set.workoutId ? workoutById.get(set.workoutId) : undefined;
    const effort = effortColumns(set.effort);
    const delta =
      set.confirmedReps !== null ? String(set.confirmedReps - set.detectedReps) : '';
    lines.push(
      [
        csvEscape(set.workoutId),
        csvEscape(workout?.startedAt ?? ''),
        csvEscape(set.id),
        csvEscape(EXERCISE_LABELS[set.exercise]),
        csvEscape(set.mode),
        csvEscape(set.setType),
        csvEscape(set.setOrder),
        csvEscape(set.startedAt),
        csvEscape(set.endedAt),
        csvEscape(set.status),
        csvEscape(set.enteredLoad),
        csvEscape(set.enteredUnit),
        csvEscape(Math.round(set.loadKg * 10_000) / 10_000),
        csvEscape(set.targetReps),
        csvEscape(set.detectedReps),
        csvEscape(set.confirmedReps),
        csvEscape(delta),
        csvEscape(effort.type),
        csvEscape(effort.value),
        csvEscape(set.painReported ? 'yes' : 'no'),
        csvEscape(Math.round(set.coverage * 1000) / 1000),
        csvEscape(set.interrupted ? 'yes' : 'no'),
        csvEscape(set.observations.map((o) => `${o.code}:${o.state}`).join('|')),
        csvEscape(set.notes),
      ].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export type JsonExportInput = {
  workouts: readonly ExportWorkout[];
  sets: readonly ExportSet[];
  proposals: readonly ExportProposal[];
  media: readonly ExportMedia[];
  provenance: ExportProvenance;
};

/** Structured JSON export with explicit provenance and no secrets or local paths. */
export function buildJsonExport(input: JsonExportInput): string {
  const payload = {
    schema: 'ai-strength-coach/export-v1',
    provenance: input.provenance,
    workouts: input.workouts.map((w) => ({
      id: w.id,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      status: w.status,
      notes: w.notes,
      revision: w.revision,
    })),
    sets: input.sets.map((s) => ({
      id: s.id,
      workoutId: s.workoutId,
      exercise: s.exercise,
      mode: s.mode,
      setType: s.setType,
      setOrder: s.setOrder,
      loadKg: s.loadKg,
      enteredLoad: s.enteredLoad,
      enteredUnit: s.enteredUnit,
      targetReps: s.targetReps,
      detectedReps: s.detectedReps,
      confirmedReps: s.confirmedReps,
      effort: s.effort,
      painReported: s.painReported,
      status: s.status,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      coverage: s.coverage,
      interrupted: s.interrupted,
      notes: s.notes,
      revision: s.revision,
      reps: s.reps.map((r) => ({
        index: r.index,
        startMs: r.startMs,
        completionMs: r.completionMs,
        partial: r.partial,
        reviewRequired: r.reviewRequired,
        coverage: r.coverage,
      })),
      observations: s.observations.map((o) => ({
        code: o.code,
        state: o.state,
        coverage: o.coverage,
        explanation: o.explanation,
        startMs: o.startMs,
        endMs: o.endMs,
      })),
    })),
    proposals: input.proposals,
    media: input.media.map((m) => ({
      id: m.id,
      setId: m.setId,
      mime: m.mime,
      durationMs: m.durationMs,
      byteSize: m.byteSize,
      sha256: m.sha256,
      retained: m.retained,
      syncStatus: m.syncStatus,
      createdAt: m.createdAt,
    })),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function exportFileBaseName(prefix: string, now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${prefix}-${y}${m}${d}-${hh}${mm}`;
}
