import type { Exercise, RepPhase } from '@asc/contracts';
import type { EngineConfig } from '../config';
import { mean, median } from '../geometry';
import type { DerivedSample } from '../derive';
import {
  finalizeDraft,
  RepWindow,
  type RepDraft,
  type RepTracker,
  type TrackerTick,
} from './types';

export type DeadliftBaseline = {
  /** Standing knee angle captured during unloaded calibration, if practical. */
  standingKneeAngle: number | null;
  standingTorsoAngle: number | null;
  torsoPx: number;
};

type SetupSample = {
  t: number;
  hipY: number;
  shoulderY: number;
  kneeAngle: number | null;
  torsoAngle: number | null;
};

type SetupAnchor = {
  hipY: number;
  shoulderY: number;
  kneeAngle: number | null;
  torsoAngle: number | null;
};

/**
 * Conventional deadlift cycle: FLOOR_SETUP -> ASCENT -> TOP -> RETURN -> FLOOR_SETUP.
 *
 * One rep is counted at the confirmed stable top (completed ascent). Lowering
 * is never counted as a second rep. The setup anchor is captured from the
 * lifter's own stable ready pose after arming; floor contact and bar clearance
 * are not inferred.
 */
export class DeadliftTracker implements RepTracker {
  readonly exercise: Exercise = 'CONVENTIONAL_DEADLIFT';

  private phaseValue: RepPhase = 'FLOOR_SETUP';
  private window: RepWindow | null = null;
  private startMs = 0;
  private setupSamples: SetupSample[] = [];
  private setup: SetupAnchor | null = null;
  private anchorSince: number | null = null;
  private topAt: number | null = null;
  private returnDwellStart: number | null = null;
  private maxShoulderRise = 0;
  private maxHipRise = 0;
  private maxHipLead = 0;
  private hipLeadHoldMs = 0;
  private hipLeadSince: number | null = null;
  private topTorsoAngles: number[] = [];
  private lastT: number | null = null;

  constructor(
    private readonly baseline: DeadliftBaseline,
    private readonly config: EngineConfig,
  ) {}

  get phase(): RepPhase {
    return this.phaseValue;
  }

  reset(_reason: string): void {
    this.phaseValue = 'FLOOR_SETUP';
    this.window = null;
    this.startMs = 0;
    this.setupSamples = [];
    this.setup = null;
    this.anchorSince = null;
    this.topAt = null;
    this.returnDwellStart = null;
    this.maxShoulderRise = 0;
    this.maxHipRise = 0;
    this.maxHipLead = 0;
    this.hipLeadHoldMs = 0;
    this.hipLeadSince = null;
    this.topTorsoAngles = [];
    this.lastT = null;
  }

  pendingDurationMs(nowMs: number): number {
    if (this.phaseValue === 'ASCENT' && this.window) return nowMs - this.startMs;
    return 0;
  }

  private metricAvailability(sample: DerivedSample): Record<string, boolean> {
    return {
      shoulderHipRise: sample.shoulderY !== null && sample.hipY !== null,
      kneeAngle: sample.kneeAngle !== null,
      torsoAngle: sample.torsoAngle !== null,
    };
  }

  private captureSetup(sample: DerivedSample): void {
    if (sample.hipY === null || sample.shoulderY === null) return;
    const cfg = this.config.autoStart;
    this.setupSamples.push({
      t: sample.t,
      hipY: sample.hipY,
      shoulderY: sample.shoulderY,
      kneeAngle: sample.kneeAngle,
      torsoAngle: sample.torsoAngle,
    });
    this.setupSamples = this.setupSamples.filter((s) => sample.t - s.t <= cfg.setupStableMs + 300);
    const fresh = this.setupSamples.filter((s) => sample.t - s.t >= cfg.setupStableMs);
    if (fresh.length === 0) {
      this.setup = null;
      this.anchorSince = null;
      return;
    }
    this.setup = {
      hipY: median(fresh.map((s) => s.hipY)) ?? sample.hipY,
      shoulderY: median(fresh.map((s) => s.shoulderY)) ?? sample.shoulderY,
      kneeAngle: median(
        fresh.map((s) => s.kneeAngle).filter((v): v is number => v !== null),
      ),
      torsoAngle: median(
        fresh.map((s) => s.torsoAngle).filter((v): v is number => v !== null),
      ),
    };
    if (this.anchorSince === null) this.anchorSince = sample.t - cfg.setupStableMs;
  }

  update(sample: DerivedSample): TrackerTick {
    if (this.lastT !== null && sample.t < this.lastT) {
      return { phase: this.phaseValue, departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }
    this.lastT = sample.t;
    const cfg = this.config.deadlift;

    if (this.phaseValue === 'FLOOR_SETUP') {
      if (!sample.complete || sample.hipY === null || sample.shoulderY === null) {
        // Setup must be re-established from fresh valid samples.
        this.setupSamples = [];
        this.setup = null;
        this.anchorSince = null;
        return { phase: 'FLOOR_SETUP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: null };
      }
      this.captureSetup(sample);
      if (!this.setup) {
        return { phase: 'FLOOR_SETUP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.anchorSince };
      }
      const hipRise = (this.setup.hipY - sample.hipY) / this.baseline.torsoPx;
      const shoulderRise = (this.setup.shoulderY - sample.shoulderY) / this.baseline.torsoPx;
      const rising = sample.hipY < this.setup.hipY || sample.shoulderY < this.setup.shoulderY;
      const departed =
        rising && (hipRise >= cfg.departureRiseTorso || shoulderRise >= cfg.departureRiseTorso);
      if (!departed) {
        return { phase: 'FLOOR_SETUP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.anchorSince };
      }
      this.window = new RepWindow(sample.t);
      this.window.add(sample, this.metricAvailability(sample));
      this.startMs = sample.t;
      this.maxHipRise = Math.max(0, hipRise);
      this.maxShoulderRise = Math.max(0, shoulderRise);
      this.maxHipLead = 0;
      this.hipLeadHoldMs = 0;
      this.hipLeadSince = null;
      this.phaseValue = 'ASCENT';
      this.anchorSince = null;
      return { phase: 'ASCENT', departed: true, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    if (this.phaseValue === 'TOP') {
      // Waiting for a controlled return to the setup region before another rep.
      const setup = this.setup;
      if (!sample.complete || sample.hipY === null || sample.shoulderY === null || !setup) {
        this.returnDwellStart = null;
        return { phase: 'TOP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.topAt };
      }
      const hipRise = (setup.hipY - sample.hipY) / this.baseline.torsoPx;
      const shoulderRise = (setup.shoulderY - sample.shoulderY) / this.baseline.torsoPx;
      const backAtSetup = hipRise <= cfg.returnTorso && shoulderRise <= cfg.returnTorso;
      if (!backAtSetup) {
        this.returnDwellStart = null;
        return { phase: 'TOP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.topAt };
      }
      if (this.returnDwellStart === null) this.returnDwellStart = sample.t;
      if (sample.t - this.returnDwellStart < cfg.dwellMs) {
        return { phase: 'TOP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.topAt };
      }
      // Controlled return observed: re-anchor for the next rep.
      this.phaseValue = 'FLOOR_SETUP';
      this.topAt = null;
      this.returnDwellStart = null;
      this.setupSamples = [];
      this.setup = null;
      this.anchorSince = null;
      this.window = null;
      this.captureSetup(sample);
      return { phase: 'FLOOR_SETUP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: this.anchorSince };
    }

    if (this.window === null) {
      this.reset('missing window');
      return { phase: 'FLOOR_SETUP', departed: false, completed: null, partial: null, atAnchor: true, anchorSinceMs: null };
    }
    this.window.add(sample, this.metricAvailability(sample));
    if (sample.hipY === null || sample.shoulderY === null || !this.setup) {
      return { phase: 'ASCENT', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }
    const hipRise = (this.setup.hipY - sample.hipY) / this.baseline.torsoPx;
    const shoulderRise = (this.setup.shoulderY - sample.shoulderY) / this.baseline.torsoPx;
    if (hipRise > this.maxHipRise) this.maxHipRise = hipRise;
    if (shoulderRise > this.maxShoulderRise) this.maxShoulderRise = shoulderRise;
    const hipLead = hipRise - shoulderRise;
    if (hipLead > this.maxHipLead) this.maxHipLead = hipLead;
    if (hipLead >= cfg.hipLeadTorso) {
      if (this.hipLeadSince === null) this.hipLeadSince = sample.t;
      this.hipLeadHoldMs = Math.max(this.hipLeadHoldMs, sample.t - this.hipLeadSince);
    } else {
      this.hipLeadSince = null;
    }
    if (shoulderRise >= cfg.topRiseTorso * 0.7) {
      if (sample.torsoAngle !== null) this.topTorsoAngles.push(sample.torsoAngle);
    }

    const kneesExtended =
      sample.kneeAngle !== null && this.baseline.standingKneeAngle !== null
        ? sample.kneeAngle >= this.baseline.standingKneeAngle - cfg.topKneeToleranceDeg
        : hipRise >= 0.2;
    const atTop = shoulderRise >= cfg.topRiseTorso && kneesExtended && sample.t - this.startMs >= cfg.minRepMs;
    if (!atTop) {
      return { phase: 'ASCENT', departed: false, completed: null, partial: null, atAnchor: false, anchorSinceMs: null };
    }

    // Count at the confirmed stable top, before the return.
    const draft = this.buildDraft(sample.t);
    this.phaseValue = 'TOP';
    this.topAt = sample.t;
    this.returnDwellStart = null;
    return { phase: 'TOP', departed: false, completed: draft, partial: null, atAnchor: true, anchorSinceMs: sample.t };
  }

  flush(nowMs: number): RepDraft | null {
    if (this.window === null || this.phaseValue !== 'ASCENT') return null;
    const draft = this.buildDraft(nowMs);
    draft.partial = true;
    draft.reviewRequired = true;
    this.phaseValue = 'FLOOR_SETUP';
    this.window = null;
    this.setupSamples = [];
    this.setup = null;
    return draft;
  }

  private buildDraft(completionMs: number): RepDraft {
    const window = this.window ?? new RepWindow(this.startMs);
    const endMs: number | null = null;
    return finalizeDraft({
      window,
      startMs: this.startMs,
      turnMs: null,
      completionMs,
      endMs,
      phaseDurationsMs: {
        ascentMs: completionMs - this.startMs,
        returnMs: null,
        repDurationMs: completionMs - this.startMs,
      },
      metrics: {
        shoulderRiseTorso: this.maxShoulderRise,
        hipRiseTorso: this.maxHipRise,
        hipLeadTorso: this.maxHipLead,
        hipLeadHoldMs: this.hipLeadHoldMs,
        setupKneeAngleDeg: this.setup?.kneeAngle ?? null,
        topTorsoAngleDeg: median(this.topTorsoAngles) ?? mean(this.topTorsoAngles),
        standingKneeAngleDeg: this.baseline.standingKneeAngle,
      },
      partial: false,
      minCoverage: this.config.observations.minCoverage,
      bottomWindow: null,
    });
  }
}
