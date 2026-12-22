import type { Exercise, RepPhase } from '@asc/contracts';
import type { DerivedSample } from '../derive';

export type MetricCoverage = { valid: number; total: number };

export type RepDraft = {
  startMs: number;
  turnMs: number | null;
  completionMs: number;
  /** Present when the tracker observed a return-to-anchor after a deadlift top. */
  endMs: number | null;
  phaseDurationsMs: Record<string, number | null>;
  metrics: Record<string, number | null>;
  coverage: number;
  metricCoverage: Record<string, MetricCoverage>;
  partial: boolean;
  reviewRequired: boolean;
  /** Metric ids observed with >= 80% coverage during this rep. */
  validMetricIds: string[];
  /** Evidence window used by observation rules. */
  bottomWindow: { startMs: number; endMs: number } | null;
};

export type TrackerTick = {
  phase: RepPhase;
  /** Motion departure from the exercise anchor was observed. */
  departed: boolean;
  completed: RepDraft | null;
  partial: RepDraft | null;
  /** True while the lifter is at the anchor with no pending movement. */
  atAnchor: boolean;
  /** Timestamp of the start of the current stable anchor dwell, if any. */
  anchorSinceMs: number | null;
};

export interface RepTracker {
  readonly exercise: Exercise;
  readonly phase: RepPhase;
  update(sample: DerivedSample): TrackerTick;
  reset(reason: string): void;
  /** Pending movement duration in ms, used to distinguish pause from end-of-set. */
  pendingDurationMs(nowMs: number): number;
}

export const emptyTick = (phase: RepPhase): TrackerTick => ({
  phase,
  departed: false,
  completed: null,
  partial: null,
  atAnchor: phase === 'ANCHOR' || phase === 'FLOOR_SETUP',
  anchorSinceMs: null,
});

/** Accumulates coverage over a rep window without storing raw frames. */
export class RepWindow {
  samples = 0;
  completeSamples = 0;
  private readonly metricTotal = new Map<string, number>();
  private readonly metricValid = new Map<string, number>();

  constructor(readonly startMs: number) {}

  add(sample: DerivedSample, metricAvailability: Record<string, boolean>): void {
    this.samples += 1;
    if (sample.complete) this.completeSamples += 1;
    for (const [metric, available] of Object.entries(metricAvailability)) {
      this.metricTotal.set(metric, (this.metricTotal.get(metric) ?? 0) + 1);
      if (available) this.metricValid.set(metric, (this.metricValid.get(metric) ?? 0) + 1);
    }
  }

  coverage(): number {
    return this.samples === 0 ? 0 : this.completeSamples / this.samples;
  }

  metricCoverage(): Record<string, MetricCoverage> {
    const out: Record<string, MetricCoverage> = {};
    for (const [metric, total] of this.metricTotal) {
      out[metric] = { valid: this.metricValid.get(metric) ?? 0, total };
    }
    return out;
  }

  /** Metrics with at least the requested coverage fraction. */
  validMetrics(minCoverage: number): string[] {
    const out: string[] = [];
    for (const [metric, total] of this.metricTotal) {
      if (total === 0) continue;
      const valid = this.metricValid.get(metric) ?? 0;
      if (valid / total >= minCoverage) out.push(metric);
    }
    return out;
  }
}

export function metricCoverageValue(
  coverage: Record<string, MetricCoverage>,
  metric: string,
): number {
  const entry = coverage[metric];
  if (!entry || entry.total === 0) return 0;
  return entry.valid / entry.total;
}

export function finalizeDraft(input: {
  window: RepWindow;
  startMs: number;
  turnMs: number | null;
  completionMs: number;
  endMs: number | null;
  phaseDurationsMs: Record<string, number | null>;
  metrics: Record<string, number | null>;
  partial: boolean;
  minCoverage: number;
  bottomWindow: { startMs: number; endMs: number } | null;
}): RepDraft {
  const coverage = input.window.coverage();
  const metricCoverage = input.window.metricCoverage();
  const validMetricIds = input.window.validMetrics(input.minCoverage);
  const reviewRequired =
    input.partial ||
    coverage < input.minCoverage ||
    Object.values(metricCoverage).some(
      (entry) => entry.total > 0 && entry.valid / entry.total < input.minCoverage,
    );
  return {
    startMs: input.startMs,
    turnMs: input.turnMs,
    completionMs: input.completionMs,
    endMs: input.endMs,
    phaseDurationsMs: input.phaseDurationsMs,
    metrics: input.metrics,
    coverage,
    metricCoverage,
    partial: input.partial,
    reviewRequired,
    validMetricIds,
    bottomWindow: input.bottomWindow,
  };
}
