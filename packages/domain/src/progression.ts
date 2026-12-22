import type { Effort, Exercise, SetType } from '@asc/contracts';
import { POLICY_VERSION } from '@asc/contracts';
import { cleanWeight, roundDownToIncrement } from './units';

/**
 * Deterministic progression policy v1.
 *
 * Conservative prototype heuristics for healthy adult users — not a validated
 * individualized program. First matching rule wins. Never auto-applied.
 * No LLM may influence a load decision.
 */
export type ProposalPolicyConfig = {
  version: string;
  minCoverage: number;
  materialDisagreementReps: number;
  reductionFraction: number;
  maxIncreaseFraction: number;
  requiredComparableSets: number;
};

export const PROPOSAL_POLICY_V1: ProposalPolicyConfig = {
  version: POLICY_VERSION,
  minCoverage: 0.8,
  materialDisagreementReps: 1,
  reductionFraction: 0.075,
  maxIncreaseFraction: 0.05,
  requiredComparableSets: 2,
};

export type PriorWorkSet = {
  exercise: Exercise;
  setType: SetType;
  loadKg: number;
  targetReps: number;
  confirmedReps: number;
  effort: Effort | null;
  trackingCoverage: number;
  painReported: boolean;
  setInterrupted: boolean;
  correctedDisagreement: number;
};

export type ProgressionInput = {
  exercise: Exercise;
  scope?: 'NEXT_SET' | 'NEXT_SESSION';
  setType: SetType;
  confirmedLoadKg: number | null;
  targetReps: number | null;
  confirmedReps: number | null;
  detectedReps: number | null;
  /** Absolute difference between auto-detected and user-confirmed reps. */
  correctedDisagreement: number;
  effort: Effort | null;
  effortConflicted?: boolean;
  comfortable?: boolean | null;
  userReportedFailedOrAbortedRep?: boolean;
  painReported: boolean;
  trackingCoverage: number;
  setInterrupted: boolean;
  /** Smallest available load increment in kg. */
  incrementKg: number;
  maxLoadKg?: number | null;
  priorWorkSets?: readonly PriorWorkSet[];
};

export type ProposalDecision =
  | 'STOP_FOR_PAIN'
  | 'HOLD_OR_MANUAL'
  | 'REDUCE_OR_STOP'
  | 'HOLD'
  | 'INCREASE_NEXT_SESSION';

export type ProposalResult = {
  decision: ProposalDecision;
  scope: 'NEXT_SET' | 'NEXT_SESSION';
  proposedLoadKg: number | null;
  proposedReps: number | null;
  reasonCode: string;
  explanation: string;
  alternatives: string[];
  policyVersion: string;
  inputs: {
    confirmedLoadKg: number | null;
    targetReps: number | null;
    confirmedReps: number | null;
    effort: Effort | null;
    trackingCoverage: number;
  };
};

function effortBand(effort: Effort | null): {
  highEffort: boolean;
  moderateEffort: boolean;
  lowEffort: boolean;
  missing: boolean;
} {
  if (!effort || effort.type === 'SKIPPED' || effort.type === 'UNSURE') {
    return { highEffort: false, moderateEffort: false, lowEffort: false, missing: true };
  }
  if (effort.type === 'RIR') {
    const v = effort.value;
    return {
      highEffort: v <= 1,
      moderateEffort: v >= 2 && v <= 3,
      lowEffort: v >= 4,
      missing: false,
    };
  }
  // RPE 1–10, 0.5 increments allowed by contract validation.
  const v = effort.value;
  return {
    highEffort: v >= 9,
    moderateEffort: v >= 7 && v <= 8.5,
    lowEffort: v <= 6.5,
    missing: false,
  };
}

function describeEffort(effort: Effort | null): string {
  if (!effort) return 'no effort reported';
  switch (effort.type) {
    case 'RPE':
      return `RPE ${effort.value}`;
    case 'RIR':
      return `RIR ${effort.value}`;
    case 'SKIPPED':
      return 'effort skipped';
    case 'UNSURE':
      return 'effort uncertain';
  }
}

function describeLoad(kg: number | null): string {
  return kg === null ? 'load not confirmed' : `${cleanWeight(kg, 2)} kg`;
}

export function proposeNext(
  input: ProgressionInput,
  policy: ProposalPolicyConfig = PROPOSAL_POLICY_V1,
): ProposalResult {
  const scope = input.scope ?? 'NEXT_SET';
  const base = {
    scope,
    policyVersion: policy.version,
    inputs: {
      confirmedLoadKg: input.confirmedLoadKg,
      targetReps: input.targetReps,
      confirmedReps: input.confirmedReps,
      effort: input.effort,
      trackingCoverage: input.trackingCoverage,
    },
  };
  const holdManual = (
    reasonCode: string,
    explanation: string,
    alternatives: string[] = [],
  ): ProposalResult => ({
    ...base,
    decision: 'HOLD_OR_MANUAL',
    proposedLoadKg: null,
    proposedReps: null,
    reasonCode,
    explanation,
    alternatives,
  });

  // Rule 1: reported pain/discomfort blocks any load or rep proposal.
  if (input.painReported) {
    return {
      ...base,
      decision: 'STOP_FOR_PAIN',
      proposedLoadKg: null,
      proposedReps: null,
      reasonCode: 'PAIN_REPORTED',
      explanation:
        'You reported pain or discomfort. No load or rep suggestion is made. Consider stopping this exercise; if pain persists or symptoms are concerning, seek advice from an appropriate health professional.',
      alternatives: ['End this exercise', 'Record notes about what you felt'],
    };
  }

  // Rule 2: interrupted set, unreliable tracking, material disagreement or missing data.
  if (input.setInterrupted) {
    return holdManual(
      'SET_INTERRUPTED',
      'The set was interrupted, so the analysis may be incomplete. No increase is suggested; verify the load and reps before continuing.',
      ['Enter load and reps manually'],
    );
  }
  if (!Number.isFinite(input.trackingCoverage) || input.trackingCoverage < policy.minCoverage) {
    return holdManual(
      'TRACKING_UNRELIABLE',
      `Tracking coverage was ${Math.round(Math.min(1, Math.max(0, input.trackingCoverage)) * 100)}%, below the ${Math.round(policy.minCoverage * 100)}% needed for an automated suggestion. Verify the set manually.`,
      ['Review the set and confirm reps manually'],
    );
  }
  if (input.detectedReps !== null && input.confirmedReps !== null) {
    const disagreement = Math.abs(input.detectedReps - input.confirmedReps);
    if (disagreement > policy.materialDisagreementReps) {
      return holdManual(
        'MATERIAL_DISAGREEMENT',
        `The automatic count (${input.detectedReps}) and your confirmed count (${input.confirmedReps}) differ by more than ${policy.materialDisagreementReps} rep, so no automated change is suggested. Your confirmed count is used.`,
        ['Hold the current load', 'Choose the next load manually'],
      );
    }
  }
  if (
    input.confirmedLoadKg === null ||
    input.targetReps === null ||
    input.confirmedReps === null ||
    !Number.isFinite(input.confirmedLoadKg) ||
    !Number.isFinite(input.targetReps) ||
    !Number.isFinite(input.confirmedReps)
  ) {
    return holdManual(
      'MISSING_CONFIRMED_DATA',
      'A confirmed load and rep count are needed before a suggestion can be made.',
      ['Enter load and actual reps'],
    );
  }
  if (input.effortConflicted) {
    return holdManual(
      'EFFORT_CONFLICT',
      'The reported effort values conflict. Choose which one to use before a suggestion is made.',
      ['Confirm RPE or RIR'],
    );
  }

  const load = input.confirmedLoadKg;
  const target = input.targetReps;
  const reps = input.confirmedReps;
  const band = effortBand(input.effort);
  const incremental = (value: number): number => roundDownToIncrement(value, input.incrementKg);
  const missedTarget = reps < target;

  // Rule 5 (checked before low-effort increase; rows 3/4 do not match skipped effort).
  if (input.setType === 'WARMUP' || band.missing) {
    const reasonCode = input.setType === 'WARMUP' ? 'WARMUP_ONLY' : 'EFFORT_MISSING';
    const comfortable = input.comfortable === true;
    if (comfortable) {
      return {
        ...base,
        decision: 'HOLD',
        proposedLoadKg: cleanWeight(load, 2),
        proposedReps: target,
        reasonCode: `${reasonCode}_HOLD_COMFORTABLE`,
        explanation:
          input.setType === 'WARMUP'
            ? `This was a warm-up set (${describeLoad(load)}, ${reps} of ${target} reps). Working load is never increased from warm-up data; holding ${cleanWeight(load, 2)} kg is suggested because you confirmed it felt comfortable.`
            : `No effort rating was recorded (${describeEffort(input.effort)}), so no increase is suggested. Holding ${cleanWeight(load, 2)} kg is suggested because you confirmed the set felt comfortable.`,
        alternatives: ['Choose the next load manually'],
      };
    }
    return holdManual(
      reasonCode,
      input.setType === 'WARMUP'
        ? `This was a warm-up set (${describeLoad(load)}). No increase is suggested; choose the next load manually or confirm it felt comfortable.`
        : `No effort rating was recorded (${describeEffort(input.effort)}), so no increase is suggested. Confirm the set felt comfortable to hold the current load, or choose manually.`,
      ['Hold the current load', 'Choose the next load manually'],
    );
  }

  // Rule 3: high effort, missed target or failed/aborted rep -> optional reduction.
  if (band.highEffort || missedTarget || input.userReportedFailedOrAbortedRep) {
    const rawReduced = load * (1 - policy.reductionFraction);
    let reduced = incremental(rawReduced);
    if (input.maxLoadKg !== null && input.maxLoadKg !== undefined) {
      reduced = Math.min(reduced, input.maxLoadKg);
    }
    if (reduced <= 0 || reduced >= load || (input.incrementKg > 0 && reduced < input.incrementKg)) {
      return {
        ...base,
        decision: 'REDUCE_OR_STOP',
        proposedLoadKg: null,
        proposedReps: null,
        reasonCode:
          band.highEffort || input.userReportedFailedOrAbortedRep
            ? 'HIGH_EFFORT_NO_FEASIBLE_REDUCTION'
            : 'MISSED_TARGET_NO_FEASIBLE_REDUCTION',
        explanation: `You reported ${describeEffort(input.effort)}${missedTarget ? ` and completed ${reps} of ${target} target reps` : ''} at ${cleanWeight(load, 2)} kg. No smaller load fits your available increments, so there is no load reduction to suggest. Consider resting longer or ending this exercise; there is no suggestion to push through.`,
        alternatives: ['Rest longer', 'End this exercise'],
      };
    }
    const pct = Math.round(((load - reduced) / load) * 100);
    return {
      ...base,
      decision: 'REDUCE_OR_STOP',
      proposedLoadKg: cleanWeight(reduced, 2),
      proposedReps: target,
      reasonCode: band.highEffort
        ? 'HIGH_EFFORT'
        : missedTarget
          ? 'MISSED_TARGET'
          : 'FAILED_OR_ABORTED_REP',
      explanation: `You reported ${describeEffort(input.effort)}${missedTarget ? ` with ${reps} of ${target} target reps` : ''} at ${cleanWeight(load, 2)} kg. An optional reduced load of ${cleanWeight(reduced, 2)} kg (about ${pct}% less, rounded down to your increment) is offered, or you can rest longer or end this exercise. There is no suggestion to push through.`,
      alternatives: ['Rest longer', 'End this exercise', 'Keep the current load manually'],
    };
  }

  // Rule 4: RIR 2–3 or RPE 7–8.5 with target met -> hold.
  if (band.moderateEffort && !missedTarget) {
    return {
      ...base,
      decision: 'HOLD',
      proposedLoadKg: cleanWeight(load, 2),
      proposedReps: target,
      reasonCode: 'MODERATE_EFFORT_TARGET_MET',
      explanation: `You reported ${describeEffort(input.effort)} and met the target (${reps} of ${target} reps) at ${cleanWeight(load, 2)} kg with ${Math.round(input.trackingCoverage * 100)}% tracking coverage. Hold ${cleanWeight(load, 2)} kg for ${target} reps and take rest you choose.`,
      alternatives: ['Choose the next load manually'],
    };
  }

  // Rule 6: low effort, target met, adequate tracking -> hold now; next-session increase after two comparable sets.
  if (band.lowEffort && !missedTarget) {
    const comparablePrior = (input.priorWorkSets ?? []).filter(
      (s) =>
        s.exercise === input.exercise &&
        s.setType === 'WORK' &&
        s.loadKg === load &&
        s.targetReps === target &&
        s.confirmedReps >= s.targetReps &&
        !s.painReported &&
        !s.setInterrupted &&
        s.trackingCoverage >= policy.minCoverage &&
        s.correctedDisagreement <= policy.materialDisagreementReps &&
        s.effort !== null &&
        lowEffortSet(s.effort),
    );
    const eligibleCount = input.setType === 'WORK' ? comparablePrior.length + 1 : comparablePrior.length;

    if (scope !== 'NEXT_SESSION') {
      return {
        ...base,
        decision: 'HOLD',
        proposedLoadKg: cleanWeight(load, 2),
        proposedReps: target,
        reasonCode: 'KEEP_WITHIN_WORKOUT',
        explanation: `You met the target (${reps} of ${target} reps) at ${cleanWeight(load, 2)} kg with ${describeEffort(input.effort)}. Keep ${cleanWeight(load, 2)} kg for the next set. A next-session increase is only considered after two comparable confirmed work sets at this load.`,
        alternatives: ['Choose the next load manually'],
      };
    }

    if (eligibleCount < policy.requiredComparableSets) {
      return {
        ...base,
        decision: 'HOLD',
        proposedLoadKg: cleanWeight(load, 2),
        proposedReps: target,
        reasonCode: 'NEEDS_TWO_COMPARABLE_SETS',
        explanation: `This is ${eligibleCount} of ${policy.requiredComparableSets} comparable confirmed work sets at ${cleanWeight(load, 2)} kg. Hold the load for now; a next-session increase needs two comparable sets with adequate tracking and no pain report.`,
        alternatives: ['Choose the next load manually'],
      };
    }

    if (input.incrementKg <= 0) {
      return {
        ...base,
        decision: 'HOLD',
        proposedLoadKg: cleanWeight(load, 2),
        proposedReps: target,
        reasonCode: 'NO_AVAILABLE_INCREMENT',
        explanation: `No load increment is configured, so no increase can be suggested. Hold ${cleanWeight(load, 2)} kg.`,
        alternatives: ['Choose the next load manually'],
      };
    }

    const cap = load * (1 + policy.maxIncreaseFraction);
    if (input.incrementKg > cap - load + 1e-9) {
      return {
        ...base,
        decision: 'HOLD',
        proposedLoadKg: cleanWeight(load, 2),
        proposedReps: target,
        reasonCode: 'INCREMENT_EXCEEDS_CAP',
        explanation: `The smallest available increment (${cleanWeight(input.incrementKg, 2)} kg) is more than 5% of ${cleanWeight(load, 2)} kg, so no increase is suggested. Hold ${cleanWeight(load, 2)} kg.`,
        alternatives: ['Use smaller plates if available', 'Choose the next load manually'],
      };
    }
    const next = cleanWeight(load + input.incrementKg, 2);
    if (input.maxLoadKg !== null && input.maxLoadKg !== undefined && next > input.maxLoadKg) {
      return {
        ...base,
        decision: 'HOLD',
        proposedLoadKg: cleanWeight(load, 2),
        proposedReps: target,
        reasonCode: 'MAX_LOAD_REACHED',
        explanation: `The next planned load would be ${next} kg, above your configured limit of ${cleanWeight(input.maxLoadKg, 2)} kg. Hold ${cleanWeight(load, 2)} kg.`,
        alternatives: ['Choose the next load manually'],
      };
    }
    return {
      ...base,
      decision: 'INCREASE_NEXT_SESSION',
      proposedLoadKg: next,
      proposedReps: target,
      reasonCode: 'NEXT_SESSION_INCREASE',
      explanation: `You met the target (${reps} of ${target} reps) at ${cleanWeight(load, 2)} kg with ${describeEffort(input.effort)} for ${eligibleCount} comparable confirmed work sets with adequate tracking and no pain reported. A next-session increase of ${cleanWeight(input.incrementKg, 2)} kg to ${next} kg is suggested, capped at 5% of the confirmed load. Accept, edit or dismiss it.`,
      alternatives: ['Keep the current load', 'Choose the next load manually'],
    };
  }

  // Effort in a band not covered above (e.g. RPE 6.6–6.9) -> conservative hold.
  return {
    ...base,
    decision: 'HOLD',
    proposedLoadKg: cleanWeight(load, 2),
    proposedReps: target,
    reasonCode: 'CONSERVATIVE_HOLD',
    explanation: `Reported effort (${describeEffort(input.effort)}) does not clearly fit an increase band. Holding ${cleanWeight(load, 2)} kg for ${target} reps is the conservative choice.`,
    alternatives: ['Choose the next load manually'],
  };
}

function lowEffortSet(effort: Effort): boolean {
  return effortBand(effort).lowEffort;
}

/** Builds the comparable prior work sets passed into next-session progression. */
export function isEligibleComparableSet(
  set: PriorWorkSet,
  input: Pick<ProgressionInput, 'exercise' | 'confirmedLoadKg' | 'targetReps'>,
  policy: ProposalPolicyConfig = PROPOSAL_POLICY_V1,
): boolean {
  return (
    set.exercise === input.exercise &&
    set.setType === 'WORK' &&
    input.confirmedLoadKg !== null &&
    set.loadKg === input.confirmedLoadKg &&
    input.targetReps !== null &&
    set.targetReps === input.targetReps &&
    set.confirmedReps >= set.targetReps &&
    !set.painReported &&
    !set.setInterrupted &&
    set.trackingCoverage >= policy.minCoverage &&
    set.correctedDisagreement <= policy.materialDisagreementReps &&
    set.effort !== null &&
    effortBand(set.effort).lowEffort
  );
}
