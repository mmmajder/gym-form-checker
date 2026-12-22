import {
  EXERCISE_LABELS,
  KG_PER_LB,
  type Effort,
  type Exercise,
  type ObservationState,
  type RepEvent,
  type SetMode,
} from '@asc/contracts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return `${formatDate(iso)} · ${formatTime(iso)}`;
}

/** Relative duration shown as m:ss (or h:mm:ss). Missing data is shown as "—", never zero. */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Seconds with one decimal for rep phase durations, e.g. "1.2 s". */
export function formatSecondsMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return 'Not measured';
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Rest timer clock m:ss from a number of seconds. */
export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return 'Not measured';
  return `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
}

export function cleanNumber(value: number, decimals = 2): string {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return String(rounded);
}

export function convertKg(kg: number, unit: 'kg' | 'lb'): number {
  return unit === 'kg' ? kg : kg / KG_PER_LB;
}

export function toKg(value: number, unit: 'kg' | 'lb'): number {
  return unit === 'kg' ? value : value * KG_PER_LB;
}

/** Display-only conversion in the user's chosen unit; original entered value is stored separately. */
export function formatLoadFromKg(kg: number, unit: 'kg' | 'lb'): string {
  return `${cleanNumber(convertKg(kg, unit), 2)} ${unit}`;
}

/** Converts a display-unit increment to canonical kg (rounded to 6 decimals to avoid drift). */
export function incrementKgFromUnit(value: number, unit: 'kg' | 'lb'): number {
  return Math.round(toKg(value, unit) * 1_000_000) / 1_000_000;
}

export function exerciseLabel(exercise: Exercise): string {
  return EXERCISE_LABELS[exercise];
}

export function modeLabel(mode: SetMode): string {
  switch (mode) {
    case 'LIVE':
      return 'Live camera';
    case 'IMPORTED':
      return 'Imported video';
    case 'MANUAL':
      return 'Manual log';
  }
}

export function modeBadge(mode: SetMode): string {
  switch (mode) {
    case 'LIVE':
      return 'LIVE';
    case 'IMPORTED':
      return 'IMPORTED';
    case 'MANUAL':
      return 'MANUAL';
  }
}

export function effortLabel(effort: Effort | null | undefined): string {
  if (!effort) return 'Not recorded';
  switch (effort.type) {
    case 'RPE':
      return `RPE ${effort.value}`;
    case 'RIR':
      return `RIR ${effort.value}`;
    case 'SKIPPED':
      return 'Effort skipped';
    case 'UNSURE':
      return 'Effort unsure';
  }
}

export function effortShortLabel(effort: Effort | null | undefined): string {
  if (!effort) return '—';
  switch (effort.type) {
    case 'RPE':
      return `RPE ${effort.value}`;
    case 'RIR':
      return `RIR ${effort.value}`;
    case 'SKIPPED':
      return 'Skipped';
    case 'UNSURE':
      return 'Unsure';
  }
}

export function observationStateLabel(state: ObservationState): string {
  switch (state) {
    case 'OBSERVED':
      return 'Observed';
    case 'LIMITED':
      return 'Limited view';
    case 'NOT_ASSESSED':
      return 'Not assessed';
  }
}

export function observationStateTone(state: ObservationState): 'good' | 'warning' | 'neutral' {
  switch (state) {
    case 'OBSERVED':
      return 'good';
    case 'LIMITED':
      return 'warning';
    case 'NOT_ASSESSED':
      return 'neutral';
  }
}

const OBSERVATION_LABELS: Record<string, string> = {
  SQUAT_RANGE_VARIATION: 'Reduced range compared with earlier reps',
  BENCH_RANGE_VARIATION: 'Reduced range compared with earlier reps',
  SQUAT_DEPTH_PROXY: 'Hip landmark above knee at the bottom',
  TEMPO_CHANGE: 'Slower ascent than earlier reps',
  DEADLIFT_HIP_LEADS: 'Hips rose ahead of shoulders early in the ascent',
  TORSO_VARIATION: 'Torso inclination differed from earlier reps',
  BENCH_BOTTOM_VARIATION: 'Bottom position varied between reps',
};

export function observationLabel(code: string): string {
  return OBSERVATION_LABELS[code] ?? code.replace(/_/g, ' ').toLowerCase();
}

const METRIC_LABELS: Record<string, string> = {
  baselineKneeAngle: 'Baseline knee angle',
  minKneeAngle: 'Bottom knee angle',
  kneeExcursionDeg: 'Knee excursion',
  hipExcursionTorso: 'Hip descent (torso lengths)',
  bottomHipAboveKneeTorso: 'Hip above knee at bottom (torso lengths)',
  bottomTorsoAngleDeg: 'Torso angle at bottom',
  baselineElbowAngle: 'Baseline elbow angle',
  bottomElbowAngle: 'Bottom elbow angle',
  elbowExcursionDeg: 'Elbow excursion',
  wristTravelTorso: 'Wrist travel (torso lengths)',
  bottomElbowMedianDeg: 'Median bottom elbow angle',
  shoulderRiseTorso: 'Shoulder rise (torso lengths)',
  hipRiseTorso: 'Hip rise (torso lengths)',
  hipLeadTorso: 'Hip rise ahead of shoulder (torso lengths)',
  hipLeadHoldMs: 'Hip lead hold',
  setupKneeAngleDeg: 'Setup knee angle',
  topTorsoAngleDeg: 'Top torso angle',
  standingKneeAngleDeg: 'Standing knee angle',
  torsoAngleDeg: 'Torso angle',
};

export function metricLabel(key: string): string {
  if (METRIC_LABELS[key]) return METRIC_LABELS[key]!;
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/Torso$/, '(torso lengths)')
    .replace(/Ms$/, '(ms)')
    .replace(/Deg$/, 'angle');
}

/** Formats a stored metric with honest rounding (angles to nearest degree, "~" prefix). */
export function formatMetricValue(key: string, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not measured';
  if (/Angle/.test(key) || /Deg$/.test(key)) return `~${Math.round(value)}°`;
  if (/Ms$/.test(key)) return formatSecondsMs(value);
  if (/Torso|Travel/.test(key)) return `~${cleanNumber(value, 2)}×`;
  return cleanNumber(value, 2);
}

/** Ordered phase-duration rows for one rep, omitting fields that were not recorded. */
export function repPhaseRows(rep: RepEvent): Array<{ key: string; label: string; ms: number | null }> {
  const orderByExercise: Record<Exercise, string[]> = {
    BACK_SQUAT: ['descentMs', 'pauseMs', 'ascentMs', 'repDurationMs'],
    FLAT_BENCH: ['lowerMs', 'pauseMs', 'pressMs', 'repDurationMs'],
    CONVENTIONAL_DEADLIFT: ['setupMs', 'ascentMs', 'returnMs', 'repDurationMs'],
  };
  const labels: Record<string, string> = {
    descentMs: 'Descent',
    lowerMs: 'Lowering',
    pauseMs: 'Pause',
    ascentMs: 'Ascent',
    pressMs: 'Press',
    setupMs: 'Setup (ascent start)',
    returnMs: 'Return to floor',
    repDurationMs: 'Total rep',
  };
  const order = orderByExercise[rep.exercise] ?? Object.keys(rep.phaseDurationsMs);
  const seen = new Set<string>();
  const rows: Array<{ key: string; label: string; ms: number | null }> = [];
  for (const key of order) {
    if (!(key in rep.phaseDurationsMs)) continue;
    seen.add(key);
    const value = rep.phaseDurationsMs[key];
    rows.push({ key, label: labels[key] ?? metricLabel(key), ms: typeof value === 'number' ? value : null });
  }
  for (const [key, value] of Object.entries(rep.phaseDurationsMs)) {
    if (seen.has(key)) continue;
    rows.push({ key, label: labels[key] ?? metricLabel(key), ms: typeof value === 'number' ? value : null });
  }
  return rows;
}

/** Metric rows for a rep: measured values only; unavailable metrics stay explicitly "Not measured". */
export function repMetricRows(rep: RepEvent): Array<{ key: string; label: string; value: number | null }> {
  return Object.entries(rep.metrics).map(([key, value]) => ({
    key,
    label: metricLabel(key),
    value: typeof value === 'number' ? value : null,
  }));
}

export function timestampRange(startMs: number, endMs: number): string {
  return `${formatDurationMs(startMs)}–${formatDurationMs(endMs)}`;
}

export function phaseDwellLabel(phase: string): string {
  switch (phase) {
    case 'ANCHOR':
      return 'At start position';
    case 'ECCENTRIC':
      return 'Lowering';
    case 'TURN':
      return 'At turnaround';
    case 'CONCENTRIC':
      return 'Rising / pressing';
    case 'FLOOR_SETUP':
      return 'At floor setup';
    case 'ASCENT':
      return 'Pulling';
    case 'TOP':
      return 'At top';
    case 'RETURN':
      return 'Returning';
    default:
      return phase;
  }
}
