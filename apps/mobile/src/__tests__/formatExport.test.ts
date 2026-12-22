import { KG_PER_LB } from '@asc/contracts';
import {
  convertKg,
  effortLabel,
  effortShortLabel,
  exerciseLabel,
  formatClock,
  formatDurationMs,
  formatLoadFromKg,
  formatPercent,
  formatSecondsMs,
  modeBadge,
  modeLabel,
  observationLabel,
  observationStateLabel,
  toKg,
} from '@/services/format';
import { buildCsvExport, buildJsonExport, CSV_COLUMNS, type ExportSet, type ExportWorkout } from '@/services/export';

describe('display formatting and unit conversion', () => {
  it('uses the exact lb conversion factor', () => {
    expect(KG_PER_LB).toBe(0.45359237);
    expect(toKg(100, 'lb')).toBeCloseTo(45.359237, 6);
    expect(convertKg(45.359237, 'lb')).toBeCloseTo(100, 5);
    expect(toKg(60, 'kg')).toBe(60);
    expect(convertKg(60, 'kg')).toBe(60);
  });

  it('formats loads in the chosen display unit', () => {
    expect(formatLoadFromKg(60, 'kg')).toBe('60 kg');
    expect(formatLoadFromKg(45.359237, 'lb')).toBe('100 lb');
    expect(formatLoadFromKg(62.5, 'kg')).toBe('62.5 kg');
  });

  it('never presents missing measurements as zero', () => {
    expect(formatDurationMs(null)).toBe('—');
    expect(formatDurationMs(Number.NaN)).toBe('—');
    expect(formatSecondsMs(null)).toBe('Not measured');
    expect(formatPercent(null)).toBe('Not measured');
    expect(formatPercent(Number.NaN)).toBe('Not measured');
    expect(formatPercent(0.876)).toBe('88%');
  });

  it('formats durations and rest clock', () => {
    expect(formatDurationMs(65_000)).toBe('1:05');
    expect(formatDurationMs(3_725_000)).toBe('1:02:05');
    expect(formatSecondsMs(1250)).toBe('1.3 s');
    expect(formatDurationMs(-10)).toBe('—');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(125)).toBe('2:05');
  });

  it('distinguishes modes and effort states in labels', () => {
    expect(modeLabel('LIVE')).not.toBe(modeLabel('IMPORTED'));
    expect(modeBadge('IMPORTED')).not.toBe(modeBadge('LIVE'));
    expect(effortLabel(null)).toMatch(/not recorded/i);
    expect(effortLabel({ type: 'RPE', value: 8 })).toContain('8');
    expect(effortLabel({ type: 'RIR', value: 2 })).toContain('2');
    expect(effortLabel({ type: 'SKIPPED' })).not.toBe(effortLabel({ type: 'UNSURE' }));
    expect(effortShortLabel({ type: 'UNSURE' })).toMatch(/unsure/i);
  });

  it('labels lifts and observation states explicitly', () => {
    expect(exerciseLabel('BACK_SQUAT')).toBe('Barbell back squat');
    expect(exerciseLabel('FLAT_BENCH')).toBe('Flat barbell bench press');
    expect(exerciseLabel('CONVENTIONAL_DEADLIFT')).toBe('Conventional barbell deadlift');
    expect(observationStateLabel('OBSERVED')).toBe('Observed');
    expect(observationStateLabel('LIMITED')).toBe('Limited view');
    expect(observationStateLabel('NOT_ASSESSED')).toBe('Not assessed');
    expect(observationLabel('unknown_code')).toBeTruthy();
  });
});

const workouts: ExportWorkout[] = [
  { id: 'wo1', startedAt: '2026-12-20T10:00:00.000Z', endedAt: '2026-12-20T11:00:00.000Z', status: 'COMPLETE', notes: null, revision: 2 },
];

const sets: ExportSet[] = [
  {
    id: 'set1',
    workoutId: 'wo1',
    exercise: 'BACK_SQUAT',
    mode: 'LIVE',
    setType: 'WORK',
    setOrder: 1,
    loadKg: 60,
    enteredLoad: 60,
    enteredUnit: 'kg',
    targetReps: 8,
    detectedReps: 5,
    confirmedReps: 6,
    effort: { type: 'RPE', value: 8 },
    painReported: false,
    status: 'COMPLETE',
    startedAt: '2026-12-20T10:01:00.000Z',
    endedAt: '2026-12-20T10:02:00.000Z',
    coverage: 0.9,
    interrupted: false,
    notes: 'felt "good", steady',
    revision: 2,
    reps: [{ index: 0, startMs: 0, completionMs: 2500, partial: false, reviewRequired: false, coverage: { overall: 0.9 } }],
    observations: [{ code: 'KNEE_VALGUS', state: 'OBSERVED', coverage: 0.8, explanation: 'Knees tracked inward.', startMs: 0, endMs: 1000 }],
  },
  {
    id: 'set2',
    workoutId: 'wo1',
    exercise: 'FLAT_BENCH',
    mode: 'MANUAL',
    setType: 'WORK',
    setOrder: 2,
    loadKg: 40,
    enteredLoad: 40,
    enteredUnit: 'kg',
    targetReps: 10,
    detectedReps: 0,
    confirmedReps: 10,
    effort: { type: 'SKIPPED' },
    painReported: false,
    status: 'COMPLETE',
    startedAt: '2026-12-20T10:05:00.000Z',
    endedAt: '2026-12-20T10:06:00.000Z',
    coverage: 0,
    interrupted: false,
    notes: null,
    revision: 1,
    reps: [],
    observations: [],
  },
  {
    id: 'set3',
    workoutId: 'wo1',
    exercise: 'BACK_SQUAT',
    mode: 'LIVE',
    setType: 'WORK',
    setOrder: 3,
    loadKg: 60,
    enteredLoad: 60,
    enteredUnit: 'kg',
    targetReps: 8,
    detectedReps: 0,
    confirmedReps: null,
    effort: null,
    painReported: false,
    status: 'DRAFT',
    startedAt: '2026-12-20T10:10:00.000Z',
    endedAt: null,
    coverage: 0,
    interrupted: false,
    notes: null,
    revision: 1,
    reps: [],
    observations: [],
  },
];

describe('CSV and JSON export builders', () => {
  it('exports confirmed non-draft sets with separate automatic and confirmed counts', () => {
    const csv = buildCsvExport(workouts, sets);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(3);
    const first = lines[1]!;
    expect(first).toContain('set1');
    expect(first).toContain('Barbell back squat');
    expect(first).toContain('"felt ""good"", steady"');
    expect(first).toContain(',5,6,1,'); // detected 5, confirmed 6, correction delta +1
    expect(lines[2]).toContain('set2');
    expect(lines[2]).toContain('MANUAL');
    expect(csv).not.toContain('set3');
  });

  it('quotes CSV fields containing commas and quotes', () => {
    const csv = buildCsvExport(workouts, [{ ...sets[0]!, notes: 'a,b "c"' }]);
    expect(csv).toContain('"a,b ""c"""');
  });

  it('builds structured JSON with provenance and no local paths or tokens', () => {
    const json = buildJsonExport({
      workouts,
      sets,
      proposals: [],
      media: [],
      provenance: {
        exportedAt: '2026-12-20T12:00:00.000Z',
        appVersion: '0.1.0',
        schemaVersion: 1,
        modelVersion: 'pose_landmarker_lite/float16/1+sha256:59929e1d1ee9',
        rulesVersion: 'rules-v1',
        policyVersion: 'progression-v1',
        configVersion: 'engine-config-v1',
        notice: 'Prototype export.',
      },
    });
    const parsed = JSON.parse(json);
    expect(parsed.schema).toBe('ai-strength-coach/export-v1');
    expect(parsed.provenance.modelVersion).toBe('pose_landmarker_lite/float16/1+sha256:59929e1d1ee9');
    expect(parsed.provenance.policyVersion).toBe('progression-v1');
    expect(parsed.sets).toHaveLength(3);
    expect(parsed.sets[0].confirmedReps).toBe(6);
    expect(parsed.sets[0].detectedReps).toBe(5);
    expect(parsed.sets[0].observations[0].code).toBe('KNEE_VALGUS');
    expect(json).not.toMatch(/Bearer|pairingToken|file:\/\//);
  });
});
