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

export type BenchBaseline = {
  elbowAngle: number;
  wristY: number;
  torsoPx: number;
};

/**
 * Flat bench rep cycle: top anchor -> descent -> bottom reversal -> press -> top.
 * Counts on return to the calibrated top position with a dwell. Chest contact,
 * grip width, elbow flare and bar path are explicitly not assessed.
 */
export class BenchTracker implements RepTracker {
  readonly exercise: Exercise = 'FLAT_BENCH';

  private phaseValue: RepPhase = 'ANCHOR';
  private window: RepWindow | null = null;
  private startMs = 0;
  private turnMs: number | null = null;
  private minElbow = Infinity;
  private maxWristY = -Infinity;
  private maxElbowSinceTurn = -Infinity;
  private dwellStart: number | null = null;
  private anchorSince: number | null = null;
  private excursionSufficient = false;
  private bottomTorsoAngles: number[] = [];
  private bottomElbowValues: number[] = [];
  private lastT: number | null = null;

  constructor(
    private readonly baseline: BenchBaseline,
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
    this.minElbow = Infinity;
    this.maxWristY = -Infinity;
    this.maxElbowSinceTurn = -Infinity;
    this.dwellStart = null;
    this.anchorSince = null;
    this.excursionSufficient = false;
    this.bottomTorsoAngles = [];
    this.bottomElbowValues = [];
    this.lastT = null;
  }

  pendingDurationMs(nowMs: number): number {
    return this.window === null ? 0 : nowMs - this.startMs;
  }

  private metricAvailability(sample: DerivedSample): Record<string, boolean> {
    return {
      elbowAngle: sample.elbowAngle !== null,
      wristPath: sample.wristY !== null,
      torsoAngle: sample.torsoAngle !== null,
    };
  }

  update(sample: DerivedSample): TrackerTick {
    if (this.lastT !== null && sample.t < this.lastT) {
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }
    this.lastT = sample.t;
    const cfg = this.config.bench;

    if (this.phaseValue === 'ANCHOR') {
      if (!sample.complete || sample.elbowAngle === null || sample.wristY === null) {
        this.anchorSince = null;
        return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: null };
      }
      if (this.anchorSince === null) this.anchorSince = sample.t;
      const flexion = this.baseline.elbowAngle - sample.elbowAngle;
      const wristTowardTorso = sample.wristY >= this.baseline.wristY;
      if (flexion < cfg.departureFlexionDeg || !wristTowardTorso) {
        return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.anchorSince };
      }
      this.window = new RepWindow(sample.t);
      this.window.add(sample, this.metricAvailability(sample));
      this.startMs = sample.t;
      this.minElbow = sample.elbowAngle;
      this.maxWristY = sample.wristY;
      this.phaseValue = 'ECCENTRIC';
      this.anchorSince = null;
      return { phase: 'ECCENTRIC', departed: true, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    if (this.window === null) {
      this.reset('missing window');
      return { phase: 'ANCHOR', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: null };
    }
    this.window.add(sample, this.metricAvailability(sample));
    if (sample.elbowAngle === null || sample.wristY === null) {
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    if (this.phaseValue === 'ECCENTRIC') {
      if (sample.elbowAngle < this.minElbow) this.minElbow = sample.elbowAngle;
      if (sample.wristY > this.maxWristY) this.maxWristY = sample.wristY;
      const excursion = this.baseline.elbowAngle - this.minElbow;
      if (excursion >= cfg.minExcursionDeg) this.excursionSufficient = true;
      if (sample.elbowAngle <= this.minElbow + 5) {
        if (sample.torsoAngle !== null) this.bottomTorsoAngles.push(sample.torsoAngle);
        this.bottomElbowValues.push(sample.elbowAngle);
      }
      const reversed = sample.elbowAngle >= this.minElbow + cfg.turnReversalDeg;
      if (reversed) {
        if (this.excursionSufficient) {
          this.phaseValue = 'TURN';
          this.turnMs = sample.t;
          this.maxElbowSinceTurn = sample.elbowAngle;
          this.dwellStart = null;
          return { phase: 'TURN', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
        }
        this.phaseValue = 'CONCENTRIC';
        this.turnMs = sample.t;
        this.maxElbowSinceTurn = sample.elbowAngle;
      }
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    if (sample.elbowAngle > this.maxElbowSinceTurn) this.maxElbowSinceTurn = sample.elbowAngle;
    if (this.maxElbowSinceTurn - sample.elbowAngle > cfg.turnReversalDeg) {
      this.phaseValue = 'ECCENTRIC';
      this.minElbow = Math.min(this.minElbow, sample.elbowAngle);
      this.dwellStart = null;
      return { phase: 'ECCENTRIC', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    const atTop =
      sample.elbowAngle >= this.baseline.elbowAngle - cfg.returnElbowToleranceDeg &&
      sample.wristY <= this.baseline.wristY + cfg.returnWristToleranceTorso * this.baseline.torsoPx;
    if (!atTop) {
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

    const excursion = this.baseline.elbowAngle - this.minElbow;
    const isPartial = !this.excursionSufficient && excursion < cfg.minExcursionDeg;
    if (isPartial && excursion < cfg.partialMinExcursionDeg) {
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

  flush(nowMs: number): RepDraft | null {
    if (this.window === null || this.phaseValue === 'ANCHOR') return null;
    const draft = this.buildDraft(nowMs, true);
    this.reset('flushed');
    return draft;
  }

  private buildDraft(completionMs: number, partial: boolean): RepDraft {
    const window = this.window ?? new RepWindow(this.startMs);
    const turnMs = this.turnMs;
    const excursion = this.baseline.elbowAngle - this.minElbow;
    return finalizeDraft({
      window,
      startMs: this.startMs,
      turnMs,
      completionMs,
      endMs: null,
      phaseDurationsMs: {
        descentMs: turnMs === null ? null : turnMs - this.startMs,
        ascentMs: turnMs === null ? null : completionMs - turnMs,
        repDurationMs: completionMs - this.startMs,
      },
      metrics: {
        baselineElbowAngle: this.baseline.elbowAngle,
        bottomElbowAngle: this.minElbow,
        elbowExcursionDeg: excursion,
        wristTravelTorso:
          this.baseline.torsoPx > 0 ? (this.maxWristY - this.baseline.wristY) / this.baseline.torsoPx : null,
        bottomTorsoAngleDeg: median(this.bottomTorsoAngles),
        bottomElbowMedianDeg: median(this.bottomElbowValues),
      },
      partial,
      minCoverage: this.config.observations.minCoverage,
      bottomWindow: turnMs === null ? null : { startMs: this.startMs, endMs: turnMs },
    });
  }
}
