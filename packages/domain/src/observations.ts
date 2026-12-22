import { round1, round5, type Exercise, type Observation, type RepEvent } from '@asc/contracts';
import type { EngineConfig } from './config';
import { median } from './geometry';

export type ObservationDraft = Omit<Observation, 'id' | 'setId'>;

/**
 * Deterministic, rule-based observation engine.
 *
 * All thresholds are versioned config. Every observation carries timestamps,
 * evidence and coverage. At most one observation is produced per rep so cues
 * never conflict or stack. No overall form score exists.
 */
export class ObservationEngine {
  private readonly excursionHistory: number[] = [];
  private readonly ascentHistory: number[] = [];
  private readonly torsoHistory: number[] = [];
  private readonly benchBottomHistory: number[] = [];

  constructor(
    private readonly exercise: Exercise,
    private readonly config: EngineConfig,
  ) {}

  onRep(rep: RepEvent): ObservationDraft[] {
    if (rep.partial) return [];
    const obs = this.evaluate(rep);
    this.recordHistory(rep);
    return obs ? [obs] : [];
  }

  private coverageOf(rep: RepEvent, metric: string): number {
    const value = rep.coverage[metric];
    return value === undefined ? (rep.coverage.overall ?? 0) : value;
  }

  private excursionMetric(): string {
    return this.exercise === 'BACK_SQUAT' ? 'kneeExcursionDeg' : 'elbowExcursionDeg';
  }

  private torsoMetricValue(rep: RepEvent): number | null {
    const value =
      this.exercise === 'CONVENTIONAL_DEADLIFT'
        ? rep.metrics.topTorsoAngleDeg
        : (rep.metrics.bottomTorsoAngleDeg ?? rep.metrics.torsoAngleBottomDeg);
    return typeof value === 'number' ? value : null;
  }

  private recordHistory(rep: RepEvent): void {
    const minCov = this.config.observations.minCoverage;
    const overall = rep.coverage.overall ?? 0;
    const excursion = rep.metrics[this.excursionMetric()];
    if (typeof excursion === 'number' && this.coverageOf(rep, this.excursionMetric()) >= minCov) {
      this.excursionHistory.push(excursion);
    }
    const ascent = rep.phaseDurationsMs.ascentMs;
    if (typeof ascent === 'number' && ascent > 0 && overall >= minCov) {
      this.ascentHistory.push(ascent);
    }
    const torso = this.torsoMetricValue(rep);
    if (torso !== null && this.coverageOf(rep, 'torsoAngle') >= minCov) {
      this.torsoHistory.push(torso);
    }
    if (
      this.exercise === 'FLAT_BENCH' &&
      typeof rep.metrics.bottomElbowMedianDeg === 'number' &&
      overall >= minCov
    ) {
      this.benchBottomHistory.push(rep.metrics.bottomElbowMedianDeg);
    }
  }

  private evaluate(rep: RepEvent): ObservationDraft | null {
    const cfg = this.config.observations;
    const coverageOverall = rep.coverage.overall ?? 0;
    const base = { repId: rep.id, startMs: rep.startMs, endMs: rep.completionMs };

    // 1. Actionable: reduced range vs median of >= 3 earlier valid reps.
    if (this.exercise !== 'CONVENTIONAL_DEADLIFT') {
      const metric = this.excursionMetric();
      const excursion = rep.metrics[metric];
      const cov = Math.min(coverageOverall, this.coverageOf(rep, metric));
      if (typeof excursion === 'number' && this.excursionHistory.length >= cfg.minComparableReps) {
        const med = median(this.excursionHistory);
        if (med !== null && med > 0 && excursion <= med * cfg.rangeVariationRatio) {
          const code =
            this.exercise === 'BACK_SQUAT' ? 'SQUAT_RANGE_VARIATION' : 'BENCH_RANGE_VARIATION';
          const limited = cov < cfg.minCoverage;
          return {
            ...base,
            code,
            metricIds: [metric],
            evidence: {
              excursionDeg: round5(excursion),
              priorMedianDeg: round5(med),
              ratio: round1(excursion / med),
              comparableReps: this.excursionHistory.length,
            },
            coverage: cov,
            state: limited ? 'LIMITED' : 'OBSERVED',
            ...(limited ? {} : { allowedLiveCueId: 'cue_rep_shorter' }),
            explanation: `Observed range for this rep was about ${round5(excursion)}°, which is less than the earlier reps in this set.`,
          };
        }
      }
    }

    // 2. Actionable: slower ascent vs median of >= 3 earlier valid reps.
    const ascent = rep.phaseDurationsMs.ascentMs;
    if (
      typeof ascent === 'number' &&
      ascent > 0 &&
      this.ascentHistory.length >= cfg.minComparableReps
    ) {
      const med = median(this.ascentHistory);
      if (med !== null && med > 0 && ascent >= med * cfg.tempoRatio) {
        const limited = coverageOverall < cfg.minCoverage;
        return {
          ...base,
          code: 'TEMPO_CHANGE',
          metricIds: ['ascentMs'],
          evidence: {
            ascentMs: Math.round(ascent),
            priorMedianMs: Math.round(med),
            ratio: round1(ascent / med),
            comparableReps: this.ascentHistory.length,
          },
          coverage: coverageOverall,
          state: limited ? 'LIMITED' : 'OBSERVED',
          ...(limited ? {} : { allowedLiveCueId: 'cue_rep_slower' }),
          explanation: `The lift took about ${round1(ascent / 1000)} s, longer than the earlier reps in this set. It describes slowing, not why.`,
        };
      }
    }

    // 3. Deadlift hip/shoulder rise timing (review only).
    if (this.exercise === 'CONVENTIONAL_DEADLIFT') {
      const hipLead = rep.metrics.hipLeadTorso;
      const hold = rep.metrics.hipLeadHoldMs;
      const cov = Math.min(coverageOverall, this.coverageOf(rep, 'shoulderHipRise'));
      if (
        typeof hipLead === 'number' &&
        typeof hold === 'number' &&
        hipLead >= this.config.deadlift.hipLeadTorso &&
        hold >= this.config.deadlift.hipLeadHoldMs
      ) {
        return {
          ...base,
          code: 'DEADLIFT_HIP_LEADS',
          metricIds: ['hipLeadTorso', 'hipLeadHoldMs'],
          evidence: { hipLeadTorso: round1(hipLead), holdMs: Math.round(hold) },
          coverage: cov,
          state: cov < cfg.minCoverage ? 'LIMITED' : 'OBSERVED',
          explanation:
            'The hip landmark rose sooner than the shoulder landmark early in the lift. This is a difference in observed timing, not a judgement about your back.',
        };
      }
    }

    // 4. Torso inclination variation vs own earlier reps (review only).
    if (this.torsoHistory.length >= cfg.minComparableReps) {
      const torso = this.torsoMetricValue(rep);
      const med = median(this.torsoHistory);
      const cov = Math.min(coverageOverall, this.coverageOf(rep, 'torsoAngle'));
      if (
        torso !== null &&
        med !== null &&
        Math.abs(torso - med) >= cfg.torsoVariationDeg
      ) {
        return {
          ...base,
          code: 'TORSO_VARIATION',
          metricIds: ['torsoAngle'],
          evidence: {
            torsoAngleDeg: round5(torso),
            priorMedianDeg: round5(med),
            differenceDeg: round5(Math.abs(torso - med)),
            comparableReps: this.torsoHistory.length,
          },
          coverage: cov,
          state: cov < cfg.minCoverage ? 'LIMITED' : 'OBSERVED',
          explanation:
            'Torso inclination for this rep differed from earlier reps in this set. There is no single target torso angle.',
        };
      }
    }

    // 5. Squat side-view depth proxy (review only, never a depth command).
    if (this.exercise === 'BACK_SQUAT') {
      const hipAbove = rep.metrics.bottomHipAboveKneeTorso;
      const cov = Math.min(coverageOverall, this.coverageOf(rep, 'depthProxy'));
      if (typeof hipAbove === 'number' && hipAbove >= cfg.depthMarginTorso) {
        return {
          ...base,
          code: 'SQUAT_DEPTH_PROXY',
          metricIds: ['bottomHipAboveKneeTorso'],
          evidence: { hipAboveKneeTorso: round1(hipAbove), marginTorso: cfg.depthMarginTorso },
          coverage: cov,
          state: cov < cfg.minCoverage ? 'LIMITED' : 'OBSERVED',
          explanation:
            'At the lowest observed position, the hip landmark stayed above the knee landmark. The hip landmark is not the hip crease, so this is a view-based proxy, not depth certification.',
        };
      }
    }

    // 6. Bench bottom-position variation (review only).
    if (this.exercise === 'FLAT_BENCH' && this.benchBottomHistory.length >= cfg.minComparableReps) {
      const bottom = rep.metrics.bottomElbowMedianDeg;
      const med = median(this.benchBottomHistory);
      if (
        typeof bottom === 'number' &&
        med !== null &&
        Math.abs(bottom - med) >= cfg.bottomVariationDeg
      ) {
        return {
          ...base,
          code: 'BENCH_BOTTOM_VARIATION',
          metricIds: ['bottomElbowMedianDeg'],
          evidence: {
            bottomElbowDeg: round5(bottom),
            priorMedianDeg: round5(med),
            differenceDeg: round5(Math.abs(bottom - med)),
            comparableReps: this.benchBottomHistory.length,
          },
          coverage: coverageOverall,
          state: coverageOverall < cfg.minCoverage ? 'LIMITED' : 'OBSERVED',
          explanation:
            'The lowest observed elbow position differed from earlier reps in this set. Chest contact and bar path are not measured.',
        };
      }
    }

    return null;
  }
}

export function makeObservation(setId: string, seq: number, draft: ObservationDraft): Observation {
  return { id: `${setId}:obs:${seq}`, setId, ...draft };
}
