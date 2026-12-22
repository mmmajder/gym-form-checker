import type {
  Effort,
  Exercise,
  Observation,
  Proposal,
  RepEvent,
  SetType,
  Unit,
} from '@asc/contracts';
import { EXERCISE_LABELS, POLICY_VERSION } from '@asc/contracts';
import type { PriorWorkSet, ProposalResult } from '@asc/domain';
import { cleanWeight, roundDownToIncrement } from '@asc/domain';
import type { StoredProposal, StoredSet } from '@/db/repository';

/**
 * Pure builders that turn engine results and user confirmations into stored
 * set rows and progression inputs. No database or native code lives here.
 */

export const DEFAULT_TARGET_REPS = 8;
export const MAX_REPS = 30;

export function aggregateCoverage(reps: readonly RepEvent[]): number {
  if (reps.length === 0) return 0;
  const values = reps.map((rep) => {
    const overall = rep.coverage.overall;
    if (typeof overall === 'number') return overall;
    const entries = Object.values(rep.coverage);
    if (entries.length === 0) return 0;
    return entries.reduce((a, b) => a + b, 0) / entries.length;
  });
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.round(Math.min(1, Math.max(0, mean)) * 1000) / 1000;
}

export type CollectResult = {
  reps: RepEvent[];
  partials: RepEvent[];
  observations: Observation[];
  detectedReps: number;
  interrupted: boolean;
  endProposed: boolean;
  setStarted: boolean;
};

/** Collects engine events without trusting duplicate rep IDs. */
export function collectEngineEvents(events: readonly { type: string; [key: string]: unknown }[], into?: CollectResult): CollectResult {
  const result: CollectResult = into ?? {
    reps: [],
    partials: [],
    observations: [],
    detectedReps: 0,
    interrupted: false,
    endProposed: false,
    setStarted: false,
  };
  for (const event of events) {
    switch (event.type) {
      case 'SET_STARTED':
        result.setStarted = true;
        break;
      case 'REP_COMPLETED': {
        const rep = event.rep as RepEvent;
        if (!result.reps.some((r) => r.id === rep.id)) result.reps.push(rep);
        result.detectedReps = result.reps.length;
        break;
      }
      case 'REP_PARTIAL': {
        const rep = event.rep as RepEvent;
        if (!result.partials.some((r) => r.id === rep.id)) result.partials.push(rep);
        break;
      }
      case 'OBSERVATION_CREATED': {
        const obs = event.observation as Observation;
        if (!result.observations.some((o) => o.id === obs.id)) result.observations.push(obs);
        break;
      }
      case 'SET_END_PROPOSED':
        result.endProposed = true;
        break;
      case 'SET_ENDED':
        result.endProposed = false;
        break;
      case 'INTERRUPTED':
        result.interrupted = true;
        result.endProposed = false;
        break;
      default:
        break;
    }
  }
  return result;
}

export type BuildSetInput = {
  id: string;
  workoutId: string | null;
  exercise: Exercise;
  mode: StoredSet['mode'];
  setType: SetType;
  setOrder: number;
  loadKg: number;
  enteredLoad: number | null;
  enteredUnit: Unit | null;
  targetReps: number;
  confirmedReps: number | null;
  effort: Effort | null;
  painReported: boolean;
  status: StoredSet['status'];
  startedAt: string;
  endedAt: string | null;
  reps: readonly RepEvent[];
  observations: readonly Observation[];
  notes: string | null;
  interrupted: boolean;
  calibrationId: string | null;
  analysisVersion: string | null;
  sourceUri: string | null;
  revision: number;
  updatedAt: string;
  effortConflicted?: boolean;
  comfortable?: boolean | null;
  failedRepReported?: boolean;
};

export function buildStoredSet(input: BuildSetInput): StoredSet {
  const reps = [...input.reps].sort((a, b) => a.index - b.index);
  return {
    id: input.id,
    workoutId: input.workoutId,
    exercise: input.exercise,
    mode: input.mode,
    setType: input.setType,
    setOrder: input.setOrder,
    loadKg: input.loadKg,
    enteredLoad: input.enteredLoad,
    enteredUnit: input.enteredUnit,
    targetReps: Math.min(MAX_REPS, Math.max(1, Math.round(input.targetReps))),
    detectedReps: reps.filter((r) => !r.partial).length,
    confirmedReps:
      input.confirmedReps === null
        ? null
        : Math.min(MAX_REPS, Math.max(0, Math.round(input.confirmedReps))),
    effort: input.effort,
    painReported: input.painReported,
    status: input.status,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    coverage: aggregateCoverage(reps),
    reps,
    observations: [...input.observations],
    notes: input.notes,
    interrupted: input.interrupted,
    effortConflicted: Boolean(input.effortConflicted),
    comfortable: input.comfortable ?? null,
    failedRepReported: Boolean(input.failedRepReported),
    calibrationId: input.calibrationId,
    analysisVersion: input.analysisVersion,
    sourceUri: input.sourceUri,
    revision: input.revision,
    updatedAt: input.updatedAt,
  };
}

export function storedSetToPrior(set: StoredSet): PriorWorkSet | null {
  if (set.confirmedReps === null) return null;
  return {
    exercise: set.exercise,
    setType: set.setType,
    loadKg: set.loadKg,
    targetReps: set.targetReps,
    confirmedReps: set.confirmedReps,
    effort: set.effort,
    trackingCoverage: set.coverage,
    painReported: set.painReported,
    setInterrupted: set.interrupted,
    correctedDisagreement: Math.abs(set.detectedReps - set.confirmedReps),
  };
}

export type ProgressionParams = {
  set: StoredSet;
  confirmedLoadKg: number | null;
  confirmedReps: number | null;
  targetReps: number;
  incrementKg: number;
  maxLoadKg: number | null;
  priorSets: readonly StoredSet[];
  scope?: 'NEXT_SET' | 'NEXT_SESSION';
  comfortable?: boolean | null;
  effort?: Effort | null;
  effortConflicted?: boolean;
  failedRepReported?: boolean;
};

export function buildProgressionInput(params: ProgressionParams) {
  const { set } = params;
  const detected = set.reps.filter((r) => !r.partial).length;
  const confirmed = params.confirmedReps;
  const priorWorkSets: PriorWorkSet[] = [];
  for (const prior of params.priorSets) {
    const mapped = storedSetToPrior(prior);
    if (mapped) priorWorkSets.push(mapped);
  }
  return {
    exercise: set.exercise,
    scope: params.scope ?? 'NEXT_SET',
    setType: set.setType,
    confirmedLoadKg: params.confirmedLoadKg,
    targetReps: params.targetReps,
    confirmedReps: confirmed,
    detectedReps: set.detectedReps || detected,
    correctedDisagreement: confirmed === null ? 0 : Math.abs((set.detectedReps || detected) - confirmed),
    effort: params.effort !== undefined ? params.effort : set.effort,
    effortConflicted: params.effortConflicted ?? set.effortConflicted,
    comfortable: params.comfortable !== undefined ? params.comfortable : set.comfortable,
    userReportedFailedOrAbortedRep: params.failedRepReported ?? set.failedRepReported,
    painReported: set.painReported,
    trackingCoverage: set.coverage,
    setInterrupted: set.interrupted,
    incrementKg: params.incrementKg,
    maxLoadKg: params.maxLoadKg,
    priorWorkSets,
  };
}

export function storedProposalFromResult(
  result: ProposalResult,
  args: { id: string; setId: string; nowIso: string },
): StoredProposal {
  const createdAt = args.nowIso;
  const proposal: StoredProposal = {
    id: args.id,
    setId: args.setId,
    scope: result.scope,
    proposedLoadKg: result.proposedLoadKg,
    proposedReps: result.proposedReps,
    reasonCode: result.reasonCode,
    explanation: result.explanation,
    policyVersion: result.policyVersion || POLICY_VERSION,
    state: 'PROPOSED',
    acceptedLoadKg: null,
    acceptedReps: null,
    createdAt,
    updatedAt: createdAt,
  };
  return proposal;
}

export function applyProposalDecision(
  proposal: StoredProposal,
  decision: 'ACCEPTED' | 'DISMISSED' | 'EDITED',
  accepted: { loadKg: number | null; reps: number | null } | null,
  nowIso: string,
): StoredProposal {
  return {
    ...proposal,
    state: decision,
    acceptedLoadKg: accepted ? accepted.loadKg : null,
    acceptedReps: accepted ? accepted.reps : null,
    updatedAt: nowIso,
  };
}

/** Proposal rows that offer an actually actionable load or rep value. */
export function isActionableProposal(proposal: Proposal): boolean {
  return proposal.proposedLoadKg !== null || proposal.proposedReps !== null;
}

/** Reduces a proposed load to the nearest increment without ever rounding up. */
export function snapLoadToIncrement(loadKg: number, incrementKg: number): number {
  if (!(incrementKg > 0)) return cleanWeight(loadKg, 2);
  return roundDownToIncrement(loadKg, incrementKg);
}

export function seedFromSet(set: StoredSet | null, fallbackIncrementKg: number): {
  exercise: Exercise | null;
  loadInput: string;
  targetReps: number;
  label: string;
} {
  if (!set) {
    return { exercise: null, loadInput: '', targetReps: DEFAULT_TARGET_REPS, label: 'No prior confirmed set yet' };
  }
  const entered = set.enteredLoad ?? set.loadKg;
  return {
    exercise: set.exercise,
    loadInput: String(cleanWeight(entered, 2)),
    targetReps: set.targetReps,
    label: `${EXERCISE_LABELS[set.exercise]} · ${cleanWeight(set.loadKg, 2)} kg × ${set.targetReps} (last confirmed)${fallbackIncrementKg > 0 ? '' : ''}`,
  };
}

export function validateRepCount(raw: string): number | null {
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
  if (value < 0 || value > MAX_REPS) return null;
  return value;
}

export function parseEffortChoice(choice: 'RPE' | 'RIR' | 'SKIPPED' | 'UNSURE', raw: string): Effort | null {
  if (choice === 'SKIPPED' || choice === 'UNSURE') return { type: choice };
  const value = Number(raw.trim());
  if (!Number.isFinite(value)) return null;
  if (choice === 'RPE' && (value < 1 || value > 10)) return null;
  if (choice === 'RIR' && (value < 0 || value > 10)) return null;
  return choice === 'RPE' ? { type: 'RPE', value } : { type: 'RIR', value };
}
