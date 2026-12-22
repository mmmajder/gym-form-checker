import { PRESETS } from '@asc/test-fixtures';
import type { Observation, RepEvent } from '@asc/contracts';
import { MODEL_VERSION, POLICY_VERSION } from '@asc/contracts';
import { PROPOSAL_POLICY_V1, proposeNext } from '@asc/domain';
import {
  aggregateCoverage,
  applyProposalDecision,
  buildProgressionInput,
  buildStoredSet,
  parseEffortChoice,
  seedFromSet,
  snapLoadToIncrement,
  storedProposalFromResult,
  validateRepCount,
} from '@/services/session';

const now = '2026-12-20T10:00:00.000Z';

function makeRep(index: number, partial = false, overall = 0.9): RepEvent {
  return {
    id: `rep_${index}`,
    setId: 'set_1',
    index,
    startMs: index * 2000,
    completionMs: index * 2000 + 2500,
    endMs: index * 2000 + 3000,
    partial,
    reviewRequired: false,
    coverage: { overall },
    metrics: {},
    phases: {},
  } as unknown as RepEvent;
}

function makeSet(overrides: Partial<Parameters<typeof buildStoredSet>[0]> = {}) {
  return buildStoredSet({
    id: 'set_1',
    workoutId: 'wo_1',
    exercise: 'BACK_SQUAT',
    mode: 'LIVE',
    setType: 'WORK',
    setOrder: 1,
    loadKg: 60,
    enteredLoad: 60,
    enteredUnit: 'kg',
    targetReps: 8,
    confirmedReps: 8,
    effort: { type: 'RPE', value: 8 },
    painReported: false,
    status: 'COMPLETE',
    startedAt: now,
    endedAt: now,
    reps: [makeRep(0), makeRep(1), makeRep(2)],
    observations: [],
    notes: null,
    interrupted: false,
    calibrationId: 'cal_1',
    analysisVersion: MODEL_VERSION,
    sourceUri: null,
    revision: 1,
    updatedAt: now,
    comfortable: true,
    failedRepReported: false,
    ...overrides,
  });
}

describe('session builders and confirmation helpers', () => {
  it('keeps automatic rep count separate from confirmed reps and excludes partials', () => {
    const set = makeSet({ confirmedReps: 5, reps: [makeRep(0), makeRep(1), makeRep(2, true)] });
    expect(set.detectedReps).toBe(2);
    expect(set.confirmedReps).toBe(5);
    expect(set.reps).toHaveLength(3);
    expect(set.mode).toBe('LIVE');
  });

  it('aggregates coverage from overall coverage values', () => {
    expect(aggregateCoverage([])).toBe(0);
    expect(aggregateCoverage([makeRep(0, false, 0.8), makeRep(1, false, 1)])).toBeCloseTo(0.9, 5);
    expect(aggregateCoverage([makeRep(0, false, 2)])).toBe(1);
  });

  it('validates rep counts and effort inputs', () => {
    expect(validateRepCount('0')).toBe(0);
    expect(validateRepCount('30')).toBe(30);
    expect(validateRepCount('31')).toBeNull();
    expect(validateRepCount('-1')).toBeNull();
    expect(validateRepCount('2.5')).toBeNull();
    expect(validateRepCount('abc')).toBeNull();

    expect(parseEffortChoice('RPE', '7.5')).toEqual({ type: 'RPE', value: 7.5 });
    expect(parseEffortChoice('RPE', '11')).toBeNull();
    expect(parseEffortChoice('RIR', '0')).toEqual({ type: 'RIR', value: 0 });
    expect(parseEffortChoice('RIR', '2')).toEqual({ type: 'RIR', value: 2 });
    expect(parseEffortChoice('SKIPPED', '')).toEqual({ type: 'SKIPPED' });
    expect(parseEffortChoice('UNSURE', '')).toEqual({ type: 'UNSURE' });
  });

  it('snaps proposed load down to the increment and never rounds up', () => {
    expect(snapLoadToIncrement(63.4, 2.5)).toBe(62.5);
    expect(snapLoadToIncrement(62.5, 2.5)).toBe(62.5);
  });

  it('persists a deterministic proposal only with user decision, never automatic', () => {
    const set = makeSet({ reps: [makeRep(0), makeRep(1), makeRep(2)], confirmedReps: 3, effort: { type: 'RPE', value: 7 } });
    const input = buildProgressionInput({
      set,
      confirmedLoadKg: 60,
      confirmedReps: 3,
      targetReps: 8,
      incrementKg: 2.5,
      maxLoadKg: null,
      priorSets: [],
      scope: 'NEXT_SET',
    });
    const result = proposeNext(input, PROPOSAL_POLICY_V1);
    const stored = storedProposalFromResult(result, { id: 'prp_1', setId: set.id, nowIso: now });
    expect(stored.state).toBe('PROPOSED');
    expect(stored.policyVersion).toBe(POLICY_VERSION);
    expect(stored.createdAt).toBe(now);
    expect(stored.acceptedLoadKg).toBeNull();

    const accepted = applyProposalDecision(stored, 'ACCEPTED', { loadKg: stored.proposedLoadKg, reps: stored.proposedReps }, '2026-12-20T10:05:00.000Z');
    expect(accepted.state).toBe('ACCEPTED');
    expect(accepted.acceptedLoadKg).toBe(stored.proposedLoadKg);
    expect(accepted.updatedAt).toBe('2026-12-20T10:05:00.000Z');
  });

  it('blocks load increases when pain is reported and when effort is uncertain', () => {
    const set = makeSet({ painReported: true, effort: { type: 'RPE', value: 6 }, confirmedReps: 8 });
    const input = buildProgressionInput({
      set,
      confirmedLoadKg: 60,
      confirmedReps: 8,
      targetReps: 8,
      incrementKg: 2.5,
      maxLoadKg: null,
      priorSets: [],
      scope: 'NEXT_SET',
    });
    const result = proposeNext(input, PROPOSAL_POLICY_V1);
    expect(result.reasonCode).toBe('PAIN_REPORTED');
    expect(result.proposedLoadKg).toBeNull();
    expect(result.explanation.toLowerCase()).toContain('pain');
  });

  it('seeds setup from the last confirmed set and defaults without history', () => {
    const set = makeSet({ enteredLoad: 62.5, enteredUnit: 'kg' });
    const seeded = seedFromSet(set, 2.5);
    expect(seeded.exercise).toBe('BACK_SQUAT');
    expect(seeded.loadInput).toBe('62.5');
    expect(seeded.targetReps).toBe(8);
    expect(seedFromSet(null, 2.5).loadInput).toBe('');
  });

  it('manual sets have no automatic estimate', () => {
    const manual = makeSet({ mode: 'MANUAL', reps: [], confirmedReps: 10, effort: { type: 'SKIPPED' } });
    expect(manual.detectedReps).toBe(0);
    expect(manual.coverage).toBe(0);
    expect(manual.confirmedReps).toBe(10);
    expect(manual.effort).toEqual({ type: 'SKIPPED' });
  });

  it('fixture sequences are explicitly marked synthetic', () => {
    const seq = PRESETS.squatThreeReps();
    expect(seq.kind).toBe('SYNTHETIC_TEST_FIXTURE');
    expect(seq.notice).toMatch(/not real pose data/i);
  });
});
