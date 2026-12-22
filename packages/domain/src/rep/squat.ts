import type { Exercise, RepPhase } from '@asc/contracts';
import type { EngineConfig } from '../config';
import { median } from '../geometry';
import type { DerivedSample } from '../derive';
import {
  finalizeDraft,
  RepWindow,
  type RepDraft,
  type RepTracker,
  type TrackerTick,
} from './types';

export type SquatBaseline = {
  kneeAngle: number;
  hipY: number;
  torsoPx: number;
  torsoAngle: number | null;
};

/**
 * Squat rep cycle: ANCHOR -> ECCENTRIC -> TURN -> CONCENTRIC -> ANCHOR.
 * Counts on return to the calibrated standing anchor with a 150 ms dwell.
 * Shallow-but-complete cycles are counted and described as reduced range;
 * they are never silently discarded or auto-tuned into a different threshold.
 */
export class SquatTracker implements RepTracker {
  readonly exercise: Exercise = 'BACK_SQUAT';

  private phaseValue: RepPhase = 'ANCHOR';
  private window: RepWindow | null = null;
  private startMs = 0;
  private turnMs: number | null = null;
  private minKnee = Infinity;
  private maxHipDescent = 0;
  private maxKneeSinceTurn = -Infinity;
  private dwellStart: number | null = null;
  private anchorSince: number | null = null;
  private excursionTrace: Array<{ t: number; excursion: number }> = [];
  private excursionSufficient = false;
  private reversedWithoutExcursion = false;
  private bottomHipAboveKnee: number[] = [];
  private bottomTorsoAngles: number[] = [];
  private lastT: number | null = null;

  constructor(
    private readonly baseline: SquatBaseline,
    private readonly config: EngineConfig,
  ) {}

  get phase(): RepPhase {
    return this.phaseValue;
  }

  reset(_reason: string): void {
    this.phaseValue = 'ANCHOR';
    this.window = null;
    this.startMs = 0;
    this.turnMs = null;
    this.minKnee = Infinity;
    this.maxHipDescent = 0;
    this.maxKneeSinceTurn = -Infinity;
    this.dwellStart = null;
    this.anchorSince = null;
    this.excursionTrace = [];
    this.excursionSufficient = false;
    this.reversedWithoutExcursion = false;
    this.bottomHipAboveKnee = [];
    this.bottomTorsoAngles = [];
    this.lastT = null;
  }

  pendingDurationMs(nowMs: number): number {
    return this.window === null ? 0 : nowMs - this.startMs;
  }

  private kneeDescent(sample: DerivedSample): { flexion: number; descent: number } | null {
    if (sample.kneeAngle === null || sample.hipY === null) return null;
    return {
      flexion: this.baseline.kneeAngle - sample.kneeAngle,
      descent: (sample.hipY - this.baseline.hipY) / this.baseline.torsoPx,
    };
  }

  private metricAvailability(sample: DerivedSample): Record<string, boolean> {
    return {
      kneeAngle: sample.kneeAngle !== null,
      hipHeight: sample.hipY !== null,
      torsoAngle: sample.torsoAngle !== null,
      depthProxy: sample.hipY !== null && sample.kneeY !== null,
    };
  }

  private hipAboveKneeTorso(sample: DerivedSample): number | null {
    if (sample.hipY === null || sample.kneeY === null || !sample.torsoPx) return null;
    // y grows downward: positive means the hip landmark is visibly above the knee.
    return (sample.kneeY - sample.hipY) / sample.torsoPx;
  }

  update(sample: DerivedSample): TrackerTick {
    if (this.lastT !== null && sample.t < this.lastT) {
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }
    this.lastT = sample.t;
    const cfg = this.config.squat;
    const values = this.kneeDescent(sample);

    if (this.phaseValue === 'ANCHOR') {
      if (!sample.complete || values === null) {
        this.anchorSince = null;
        return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: null };
      }
      if (this.anchorSince === null) this.anchorSince = sample.t;
      const departed =
        values.flexion >= cfg.departureFlexionDeg ||
        values.descent >= cfg.departureHipDescentTorso;
      if (!departed) {
        return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.anchorSince };
      }
      // Begin a rep from this sample.
      this.window = new RepWindow(sample.t);
      this.window.add(sample, this.metricAvailability(sample));
      this.startMs = sample.t;
      this.minKnee = sample.kneeAngle ?? this.baseline.kneeAngle;
      this.maxHipDescent = Math.max(0, values.descent);
      this.phaseValue = 'ECCENTRIC';
      this.anchorSince = null;
      return { phase: 'ECCENTRIC', departed: true, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    if (this.window === null) {
      this.reset('missing window');
      return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: null };
    }
    this.window.add(sample, this.metricAvailability(sample));
    if (sample.kneeAngle === null || sample.hipY === null) {
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    if (this.phaseValue === 'ECCENTRIC') {
      const flexion = this.baseline.kneeAngle - sample.kneeAngle;
      const descent = (sample.hipY - this.baseline.hipY) / this.baseline.torsoPx;
      if (sample.kneeAngle < this.minKnee) this.minKnee = sample.kneeAngle;
      if (descent > this.maxHipDescent) this.maxHipDescent = descent;

      const excursionDeg = this.baseline.kneeAngle - this.minKnee;
      this.excursionTrace.push({ t: sample.t, excursion: excursionDeg });
      const sufficient =
        excursionDeg >= cfg.minExcursionDeg || this.maxHipDescent >= cfg.minExcursionTorso;
      if (sufficient) this.excursionSufficient = true;
      // Capture bottom-window evidence near the lowest observed position.
      if (sample.kneeAngle <= this.minKnee + 5) {
        const hipAbove = this.hipAboveKneeTorso(sample);
        if (hipAbove !== null) this.bottomHipAboveKnee.push(hipAbove);
        if (sample.torsoAngle !== null) this.bottomTorsoAngles.push(sample.torsoAngle);
      }

      const reversed =
        sample.kneeAngle >= this.minKnee + cfg.turnReversalDeg ||
        descent <= this.maxHipDescent - cfg.turnReversalTorso;
      if (reversed) {
        if (this.excursionSufficient) {
          this.phaseValue = 'TURN';
          this.turnMs = sample.t;
          this.maxKneeSinceTurn = sample.kneeAngle;
          this.dwellStart = null;
          return { phase: 'TURN', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
        }
        this.reversedWithoutExcursion = true;
        this.phaseValue = 'CONCENTRIC';
        this.turnMs = sample.t;
        this.maxKneeSinceTurn = sample.kneeAngle;
      }
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    // TURN / CONCENTRIC
    if (sample.kneeAngle > this.maxKneeSinceTurn) this.maxKneeSinceTurn = sample.kneeAngle;
    const flexedAgain = this.maxKneeSinceTurn - sample.kneeAngle > cfg.turnReversalDeg;
    if (flexedAgain) {
      // A bounce at the bottom is not a new rep.
      this.phaseValue = 'ECCENTRIC';
      this.minKnee = Math.min(this.minKnee, sample.kneeAngle);
      this.dwellStart = null;
      return { phase: 'ECCENTRIC', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    const descent = (sample.hipY - this.baseline.hipY) / this.baseline.torsoPx;
    const atAnchor =
      sample.kneeAngle >= this.baseline.kneeAngle - cfg.returnKneeToleranceDeg &&
      descent <= cfg.returnHipToleranceTorso;
    if (!atAnchor) {
      this.dwellStart = null;
      this.phaseValue = 'CONCENTRIC';
      return { phase: 'CONCENTRIC', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }
    if (this.dwellStart === null) this.dwellStart = sample.t;
    const dwell = sample.t - this.dwellStart;
    const duration = sample.t - this.startMs;
    if (dwell < cfg.dwellMs || duration < cfg.minRepMs) {
      return { phase: 'CONCENTRIC', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.dwellStart };
    }

    const excursionDeg = this.baseline.kneeAngle - this.minKnee;
    const isPartial = !this.excursionSufficient && excursionDeg < cfg.minExcursionDeg;
    if (isPartial && excursionDeg < cfg.partialMinExcursionDeg) {
      this.reset('movement too small');
      return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: sample.t };
    }

    const draft = this.buildDraft(sample.t, isPartial);
    this.reset('rep complete');
    return {
      phase: 'ANCHOR',
      departed: false,
      completed: isPartial ? null : draft,
      partial: isPartial ? draft : null,
      atAnchor: true,
      anchorSinceMs: sample.t,
    };
  }

  /** Called by the engine when the set ends or tracking is lost. */
  flush(nowMs: number): RepDraft | null {
    if (this.window === null || this.phaseValue === 'ANCHOR') return null;
    const draft = this.buildDraft(nowMs, true);
    this.reset('flushed');
    return draft;
  }

  private buildDraft(completionMs: number, partial: boolean): RepDraft {
    const window = this.window ?? new RepWindow(this.startMs);
    const cfg = this.config.squat;
    const turnMs = this.turnMs;
    const excursionDeg = this.baseline.kneeAngle - this.minKnee;
    // Pause proxy: time from first entering the bottom 10% of the rep's excursion
    // until reversal. This includes the final part of the descent, not just a static hold.
    const peak = this.excursionTrace.reduce((m, e) => Math.max(m, e.excursion), 0);
    const ninetieth = this.excursionTrace.find((e) => e.excursion >= peak * 0.9);
    const pauseMs =
      turnMs !== null && ninetieth !== undefined ? Math.max(0, turnMs - ninetieth.t) : null;
    const bottomHip = median(this.bottomHipAboveKnee);
    const bottomTorso = median(this.bottomTorsoAngles);
    const draft = finalizeDraft({
      window,
      startMs: this.startMs,
      turnMs,
      completionMs,
      endMs: null,
      phaseDurationsMs: {
        descentMs: turnMs === null ? null : turnMs - this.startMs,
        ascentMs: turnMs === null ? null : completionMs - turnMs,
        pauseMs,
        repDurationMs: completionMs - this.startMs,
      },
      metrics: {
        baselineKneeAngle: this.baseline.kneeAngle,
        minKneeAngle: this.minKnee,
        kneeExcursionDeg: excursionDeg,
        hipExcursionTorso: this.maxHipDescent,
        bottomHipAboveKneeTorso: bottomHip,
        bottomTorsoAngleDeg: bottomTorso,
      },
      partial,
      minCoverage: this.config.observations.minCoverage,
      bottomWindow:
        turnMs === null ? null : { startMs: ninetieth?.t ?? this.startMs, endMs: turnMs },
    });
    void cfg;
    return draft;
  }
}
