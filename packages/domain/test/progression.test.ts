import { describe, expect, it } from 'vitest';
import {
  isEligibleComparableSet,
  PROPOSAL_POLICY_V1,
  proposeNext,
  type PriorWorkSet,
  type ProgressionInput,
} from '../src/progression';

const base: ProgressionInput = {
  exercise: 'BACK_SQUAT',
  scope: 'NEXT_SET',
  setType: 'WORK',
  confirmedLoadKg: 100,
  targetReps: 5,
  confirmedReps: 5,
  detectedReps: 5,
  correctedDisagreement: 0,
  effort: { type: 'RIR', value: 3 },
  painReported: false,
  trackingCoverage: 0.95,
  setInterrupted: false,
  incrementKg: 2.5,
  maxLoadKg: null,
  priorWorkSets: [],
};

const priorLow: PriorWorkSet = {
  exercise: 'BACK_SQUAT',
  setType: 'WORK',
  loadKg: 100,
  targetReps: 5,
  confirmedReps: 5,
  effort: { type: 'RIR', value: 4 },
  trackingCoverage: 0.95,
  painReported: false,
  setInterrupted: false,
  correctedDisagreement: 0,
};

describe('progression policy v1 decision table', () => {
  it('rule 1: pain always stops and proposes no load or reps', () => {
    const r = proposeNext({ ...base, painReported: true, effort: { type: 'RIR', value: 4 } });
    expect(r.decision).toBe('STOP_FOR_PAIN');
    expect(r.proposedLoadKg).toBeNull();
    expect(r.proposedReps).toBeNull();
    expect(r.reasonCode).toBe('PAIN_REPORTED');
    expect(r.explanation.toLowerCase()).toContain('no load');
  });

  it('rule 2: interrupted set holds for manual entry', () => {
    const r = proposeNext({ ...base, setInterrupted: true });
    expect(r.decision).toBe('HOLD_OR_MANUAL');
    expect(r.reasonCode).toBe('SET_INTERRUPTED');
    expect(r.proposedLoadKg).toBeNull();
  });

  it('rule 2: low tracking coverage holds with coverage explanation', () => {
    const r = proposeNext({ ...base, trackingCoverage: 0.62 });
    expect(r.decision).toBe('HOLD_OR_MANUAL');
    expect(r.reasonCode).toBe('TRACKING_UNRELIABLE');
    expect(r.explanation).toContain('62%');
    expect(proposeNext({ ...base, trackingCoverage: 0.8 }).decision).not.toBe('HOLD_OR_MANUAL');
  });

  it('rule 2: material rep disagreement (>1) holds; 1 is tolerated', () => {
    const bad = proposeNext({ ...base, detectedReps: 7, confirmedReps: 5, correctedDisagreement: 2 });
    expect(bad.decision).toBe('HOLD_OR_MANUAL');
    expect(bad.reasonCode).toBe('MATERIAL_DISAGREEMENT');
    expect(bad.explanation).toContain('confirmed count is used');
    const ok = proposeNext({ ...base, detectedReps: 6, confirmedReps: 5, correctedDisagreement: 1, effort: { type: 'RIR', value: 4 }, priorWorkSets: [priorLow] });
    expect(ok.decision).not.toBe('HOLD_OR_MANUAL');
  });

  it('rule 2: missing confirmed data holds', () => {
    for (const patch of [
      { confirmedLoadKg: null },
      { targetReps: null },
      { confirmedReps: null },
    ]) {
      const r = proposeNext({ ...base, ...patch });
      expect(r.decision).toBe('HOLD_OR_MANUAL');
      expect(r.reasonCode).toBe('MISSING_CONFIRMED_DATA');
    }
  });

  it('rule 2: conflicting effort holds', () => {
    const r = proposeNext({ ...base, effortConflicted: true });
    expect(r.decision).toBe('HOLD_OR_MANUAL');
    expect(r.reasonCode).toBe('EFFORT_CONFLICT');
  });

  it('rule 3: high effort (RIR 0/1, RPE >= 9) reduces ~7.5% rounded down to increment', () => {
    for (const effort of [
      { type: 'RIR' as const, value: 1 },
      { type: 'RIR' as const, value: 0 },
      { type: 'RPE' as const, value: 9 },
      { type: 'RPE' as const, value: 10 },
    ]) {
      const r = proposeNext({ ...base, effort });
      expect(r.decision).toBe('REDUCE_OR_STOP');
      expect(r.reasonCode).toBe('HIGH_EFFORT');
      // 100 * 0.925 = 92.5 -> 92.5 (aligned to 2.5)
      expect(r.proposedLoadKg).toBe(92.5);
      expect(r.proposedReps).toBe(5);
    }
  });

  it('rule 3: high effort with no feasible reduction offers no load and no push-through', () => {
    const r = proposeNext({ ...base, confirmedLoadKg: 1, incrementKg: 2.5, effort: { type: 'RPE', value: 10 } });
    expect(r.decision).toBe('REDUCE_OR_STOP');
    expect(r.proposedLoadKg).toBeNull();
    expect(r.reasonCode).toBe('HIGH_EFFORT_NO_FEASIBLE_REDUCTION');
    expect(r.explanation.toLowerCase()).toContain('no suggestion to push through');
  });

  it('rule 3: missed target reduces; missed target without feasible reduction stops', () => {
    const r = proposeNext({ ...base, confirmedReps: 3, detectedReps: 3, effort: { type: 'RIR', value: 3 } });
    expect(r.decision).toBe('REDUCE_OR_STOP');
    expect(r.reasonCode).toBe('MISSED_TARGET');
    expect(r.proposedLoadKg).toBe(92.5);
    const none = proposeNext({ ...base, confirmedLoadKg: 1, incrementKg: 2.5, confirmedReps: 3, detectedReps: 3, effort: { type: 'RIR', value: 3 } });
    expect(none.reasonCode).toBe('MISSED_TARGET_NO_FEASIBLE_REDUCTION');
    expect(none.proposedLoadKg).toBeNull();
  });

  it('rule 3: reported failed or aborted rep reduces even with moderate effort', () => {
    const r = proposeNext({ ...base, userReportedFailedOrAbortedRep: true });
    expect(r.decision).toBe('REDUCE_OR_STOP');
    expect(r.reasonCode).toBe('FAILED_OR_ABORTED_REP');
  });

  it('rule 4: moderate effort (RIR 2-3, RPE 7-8.5) with target met holds', () => {
    for (const effort of [
      { type: 'RIR' as const, value: 2 },
      { type: 'RIR' as const, value: 3 },
      { type: 'RPE' as const, value: 7 },
      { type: 'RPE' as const, value: 8.5 },
      { type: 'RPE' as const, value: 8 },
    ]) {
      const r = proposeNext({ ...base, effort });
      expect(r.decision).toBe('HOLD');
      expect(r.proposedLoadKg).toBe(100);
      expect(r.proposedReps).toBe(5);
    }
    const r = proposeNext({ ...base, effort: { type: 'RIR', value: 3 } });
    expect(r.reasonCode).toBe('MODERATE_EFFORT_TARGET_MET');
  });

  it('rule 5: warm-up never increases; comfortable holds, otherwise manual', () => {
    const held = proposeNext({ ...base, setType: 'WARMUP', effort: { type: 'RIR', value: 2 } });
    expect(held.decision).toBe('HOLD_OR_MANUAL');
    expect(held.reasonCode).toBe('WARMUP_ONLY');
    expect(held.proposedLoadKg).toBeNull();
    const comfy = proposeNext({ ...base, setType: 'WARMUP', effort: { type: 'RIR', value: 2 }, comfortable: true });
    expect(comfy.decision).toBe('HOLD');
    expect(comfy.reasonCode).toBe('WARMUP_ONLY_HOLD_COMFORTABLE');
    expect(comfy.proposedLoadKg).toBe(100);
  });

  it('rule 5: skipped or unsure effort holds when comfortable, otherwise manual', () => {
    for (const effort of [{ type: 'SKIPPED' as const }, { type: 'UNSURE' as const }, null]) {
      const r = proposeNext({ ...base, effort });
      expect(r.decision).toBe('HOLD_OR_MANUAL');
      expect(r.reasonCode).toBe('EFFORT_MISSING');
      const comfy = proposeNext({ ...base, effort, comfortable: true });
      expect(comfy.decision).toBe('HOLD');
      expect(comfy.reasonCode).toBe('EFFORT_MISSING_HOLD_COMFORTABLE');
    }
  });

  it('rule 6: low effort keeps load within the workout even with prior sets', () => {
    const r = proposeNext({ ...base, effort: { type: 'RIR', value: 4 }, priorWorkSets: [priorLow, priorLow] });
    expect(r.decision).toBe('HOLD');
    expect(r.reasonCode).toBe('KEEP_WITHIN_WORKOUT');
    expect(r.proposedLoadKg).toBe(100);
  });

  it('rule 6: next-session increase requires two comparable sets', () => {
    const one = proposeNext({ ...base, scope: 'NEXT_SESSION', effort: { type: 'RIR', value: 4 }, priorWorkSets: [] });
    expect(one.decision).toBe('HOLD');
    expect(one.reasonCode).toBe('NEEDS_TWO_COMPARABLE_SETS');
    const two = proposeNext({ ...base, scope: 'NEXT_SESSION', effort: { type: 'RIR', value: 4 }, priorWorkSets: [priorLow] });
    expect(two.decision).toBe('INCREASE_NEXT_SESSION');
    expect(two.proposedLoadKg).toBe(102.5);
    expect(two.proposedReps).toBe(5);
    expect(two.reasonCode).toBe('NEXT_SESSION_INCREASE');
  });

  it('rule 6: non-comparable prior sets do not count', () => {
    const ineligible: PriorWorkSet[] = [
      { ...priorLow, exercise: 'FLAT_BENCH' },
      { ...priorLow, setType: 'WARMUP' },
      { ...priorLow, loadKg: 105 },
      { ...priorLow, targetReps: 6 },
      { ...priorLow, confirmedReps: 4 },
      { ...priorLow, painReported: true },
      { ...priorLow, setInterrupted: true },
      { ...priorLow, trackingCoverage: 0.5 },
      { ...priorLow, correctedDisagreement: 2 },
      { ...priorLow, effort: null },
      { ...priorLow, effort: { type: 'RIR', value: 2 } },
    ];
    for (const p of ineligible) {
      expect(isEligibleComparableSet(p, { exercise: 'BACK_SQUAT', confirmedLoadKg: 100, targetReps: 5 })).toBe(false);
    }
    const r = proposeNext({
      ...base,
      scope: 'NEXT_SESSION',
      effort: { type: 'RPE', value: 6 },
      priorWorkSets: ineligible,
    });
    expect(r.decision).toBe('HOLD');
    expect(r.reasonCode).toBe('NEEDS_TWO_COMPARABLE_SETS');
  });

  it('rule 6: increment exceeds the 5% cap, zero increment, and max load all hold', () => {
    const big = proposeNext({ ...base, scope: 'NEXT_SESSION', confirmedLoadKg: 40, incrementKg: 2.5, effort: { type: 'RIR', value: 4 }, priorWorkSets: [{ ...priorLow, loadKg: 40 }] });
    expect(big.decision).toBe('HOLD');
    expect(big.reasonCode).toBe('INCREMENT_EXCEEDS_CAP');
    const zero = proposeNext({ ...base, scope: 'NEXT_SESSION', incrementKg: 0, effort: { type: 'RIR', value: 4 }, priorWorkSets: [priorLow] });
    expect(zero.reasonCode).toBe('NO_AVAILABLE_INCREMENT');
    const capped = proposeNext({ ...base, scope: 'NEXT_SESSION', maxLoadKg: 101, effort: { type: 'RIR', value: 4 }, priorWorkSets: [priorLow] });
    expect(capped.decision).toBe('HOLD');
    expect(capped.reasonCode).toBe('MAX_LOAD_REACHED');
  });

  it('moderate effort with missed target follows rule 3, not rule 4', () => {
    const r = proposeNext({ ...base, confirmedReps: 4, detectedReps: 4, effort: { type: 'RPE', value: 8 } });
    expect(r.decision).toBe('REDUCE_OR_STOP');
    expect(r.reasonCode).toBe('MISSED_TARGET');
  });

  it('non-band effort (e.g. RPE 6.5 vs 6.6 boundary) is conservative', () => {
    const at65 = proposeNext({ ...base, effort: { type: 'RPE', value: 6.5 } });
    expect(at65.decision).toBe('HOLD');
    expect(at65.reasonCode).toBe('KEEP_WITHIN_WORKOUT');
    const at66 = proposeNext({ ...base, effort: { type: 'RPE', value: 6.6 as number } });
    // 6.6 is not representable via RPE half-steps but direct callers could pass it.
    expect(at66.decision).toBe('HOLD');
  });

  it('is deterministic and echoes inputs and policy version', () => {
    const a = proposeNext(base);
    const b = proposeNext(base);
    expect(a).toEqual(b);
    expect(a.policyVersion).toBe(PROPOSAL_POLICY_V1.version);
    expect(a.inputs.confirmedLoadKg).toBe(100);
    expect(a.inputs.trackingCoverage).toBe(0.95);
  });
});
