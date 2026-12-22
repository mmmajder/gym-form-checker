import type {
  Calibration,
  Exercise,
  Observation,
  PoseSample,
  Quality,
  RepEvent,
  SessionState,
  Side,
} from '@asc/contracts';
import { MODEL_VERSION, RULES_VERSION } from '@asc/contracts';
import {
  Calibrator,
  type CalibrationBaseline,
} from './calibration';
import { resolveConfig, type EngineConfig } from './config';
import { buildDerivedSample, requiredPointsInsideFrame, type DerivedSample } from './derive';
import { median } from './geometry';
import { makeObservation, ObservationEngine } from './observations';
import { QualityTracker } from './quality';
import { BenchTracker } from './rep/bench';
import { DeadliftTracker } from './rep/deadlift';
import { SquatTracker } from './rep/squat';
import type { RepDraft, RepTracker } from './rep/types';
import { assertTransition, canTransition } from './sessionFsm';
import { LandmarkSmoother } from './smoothing';

export type EngineEvent =
  | { type: 'CALIBRATION_PROGRESS'; progress: number; reasons: string[] }
  | { type: 'CALIBRATED'; atMs: number; calibration: Calibration; baseline: CalibrationBaseline }
  | { type: 'CALIBRATION_FAILED'; atMs: number; reasons: string[] }
  | { type: 'SET_STARTED'; atMs: number; mode: 'MANUAL' | 'AUTO' }
  | { type: 'REP_COMPLETED'; rep: RepEvent }
  | { type: 'REP_PARTIAL'; rep: RepEvent; reason: string }
  | { type: 'TRACKING_CHANGED'; atMs: number; quality: Quality }
  | { type: 'OBSERVATION_CREATED'; observation: Observation }
  | { type: 'SET_END_PROPOSED'; atMs: number; reason: string }
  | { type: 'SET_ENDED'; atMs: number; detectedReps: number; partialReps: number }
  | { type: 'INTERRUPTED'; atMs: number; reason: string };

export type EngineOptions = {
  setId: string;
  exercise: Exercise;
  side: Side;
  config?: EngineConfig;
  modelVersion?: string;
  /** Enables stable-finish + inactivity end proposal (live mode). */
  proposeAutoEnd?: boolean;
  nowIso?: () => string;
};

export type EngineSnapshot = {
  state: SessionState;
  exercise: Exercise;
  side: Side;
  detectedReps: number;
  partialReps: number;
  phase: string;
  quality: Quality;
  calibration: Calibration | null;
  lastRep: RepEvent | null;
  lastPartial: RepEvent | null;
  setStartMs: number | null;
  pendingRep: boolean;
  endProposed: boolean;
};

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Shared deterministic motion engine used by both live camera samples and
 * imported-file samples. It consumes compact landmarks only, never pixels,
 * and never performs network calls.
 */
export class MotionEngine {
  readonly config: EngineConfig;
  readonly modelVersion: string;
  readonly setId: string;
  readonly exercise: Exercise;
  readonly side: Side;

  private sessionState: SessionState = 'IDLE';
  private readonly quality: QualityTracker;
  private readonly smoother: LandmarkSmoother;
  private readonly calibrator: Calibrator;
  private readonly observations: ObservationEngine;

  private tracker: RepTracker | null = null;
  private calibrationValue: Calibration | null = null;
  private baseline: CalibrationBaseline | null = null;
  private calibrationReason: string[] = [];
  private calibrationStartedAt: number | null = null;
  private invalidSinceMs: number | null = null;
  private calibrationFailureEmitted = false;

  private totalReps = 0;
  private partialCount = 0;
  private attemptIndex = 0;
  private observationSeq = 0;
  private lastRep: RepEvent | null = null;
  private lastPartial: RepEvent | null = null;
  private setStartMs: number | null = null;
  private lastRepCompletedAt: number | null = null;
  private endProposed = false;
  private awaitingAnchor = false;
  private lastRawT: number | null = null;
  private lastCalibrationEvent: { progress: number; reasons: string[] } | null = null;

  constructor(private readonly opts: EngineOptions) {
    this.config = opts.config ?? resolveConfig();
    this.modelVersion = opts.modelVersion ?? MODEL_VERSION;
    this.setId = opts.setId;
    this.exercise = opts.exercise;
    this.side = opts.side;
    this.quality = new QualityTracker(this.exercise, this.config);
    this.smoother = new LandmarkSmoother(this.config);
    this.calibrator = new Calibrator(this.exercise, this.config);
    this.observations = new ObservationEngine(this.exercise, this.config);
  }

  get state(): SessionState {
    return this.sessionState;
  }

  private nowIso(): string {
    return (this.opts.nowIso ?? (() => new Date().toISOString()))();
  }

  private transition(to: SessionState): void {
    if (this.sessionState === to) return;
    assertTransition(this.sessionState, to);
    this.sessionState = to;
  }

  snapshot(): EngineSnapshot {
    return {
      state: this.sessionState,
      exercise: this.exercise,
      side: this.side,
      detectedReps: this.totalReps,
      partialReps: this.partialCount,
      phase: this.tracker?.phase ?? 'ANCHOR',
      quality: this.quality.current,
      calibration: this.calibrationValue,
      lastRep: this.lastRep,
      lastPartial: this.lastPartial,
      setStartMs: this.setStartMs,
      pendingRep: this.tracker !== null && this.tracker.pendingDurationMs(this.lastRawT ?? 0) > 0,
      endProposed: this.endProposed,
    };
  }

  /** IDLE/READY/COMPLETE/... -> CALIBRATING. Resets all tracking state. */
  startCalibration(atMs = 0): void {
    if (this.sessionState === 'ACTIVE' || this.sessionState === 'ARMED' || this.sessionState === 'END_PENDING') {
      this.cancel();
    }
    this.resetAnalysis();
    this.transition('CALIBRATING');
    this.calibrationStartedAt = atMs;
  }

  private resetAnalysis(): void {
    this.quality.reset();
    this.smoother.reset();
    this.calibrator.reset();
    this.tracker = null;
    this.calibrationValue = null;
    this.baseline = null;
    this.calibrationReason = [];
    this.invalidSinceMs = null;
    this.calibrationFailureEmitted = false;
    this.totalReps = 0;
    this.partialCount = 0;
    this.attemptIndex = 0;
    this.observationSeq = 0;
    this.lastRep = null;
    this.lastPartial = null;
    this.setStartMs = null;
    this.lastRepCompletedAt = null;
    this.endProposed = false;
    this.awaitingAnchor = false;
    this.lastRawT = null;
    this.lastCalibrationEvent = null;
  }

  arm(): { ok: boolean; reason?: string } {
    if (this.sessionState !== 'READY' || !this.tracker || !this.baseline) {
      return { ok: false, reason: 'Calibration must be ready before arming' };
    }
    this.transition('ARMED');
    this.awaitingAnchor = false;
    this.endProposed = false;
    return { ok: true };
  }

  disarm(): void {
    if (this.sessionState === 'ARMED') this.transition('READY');
  }

  /** Manual start is valid only while armed; starts a set, not a rep. */
  startManual(atMs: number): EngineEvent[] {
    if (this.sessionState !== 'ARMED' || !this.tracker) return [];
    return this.beginActive(atMs, 'MANUAL', true);
  }

  private beginActive(atMs: number, mode: 'MANUAL' | 'AUTO', resetTracker: boolean): EngineEvent[] {
    this.transition('ACTIVE');
    if (resetTracker) this.tracker?.reset('manual start');
    this.setStartMs = atMs;
    this.lastRepCompletedAt = null;
    this.endProposed = false;
    return [{ type: 'SET_STARTED', atMs, mode }];
  }

  /** Ends the set (touch/voice or end of file), flushing any pending attempt. */
  endSet(atMs: number, reason = 'set ended by user'): EngineEvent[] {
    const events: EngineEvent[] = [];
    if (
      this.sessionState !== 'ACTIVE' &&
      this.sessionState !== 'END_PENDING' &&
      this.sessionState !== 'INTERRUPTED'
    ) {
      return events;
    }
    const partial = this.flushPending(atMs, reason);
    if (partial) {
      const rep = this.toRepEvent(partial);
      this.partialCount += 1;
      this.lastPartial = rep;
      events.push({ type: 'REP_PARTIAL', rep, reason });
    }
    this.transition('REVIEW');
    events.push({
      type: 'SET_ENDED',
      atMs,
      detectedReps: this.totalReps,
      partialReps: this.partialCount,
    });
    return events;
  }

  /**
   * Cancels an auto-end proposal the user chose to ignore and stays in the
   * set. The inactivity window restarts from `atMs` so the proposal does not
   * immediately fire again on the next sample.
   */
  dismissEndProposal(atMs: number): boolean {
    if (this.sessionState !== 'END_PENDING' || !this.endProposed) return false;
    this.endProposed = false;
    this.lastRepCompletedAt = atMs;
    this.transition('ACTIVE');
    return true;
  }

  interrupt(atMs: number, reason: string): EngineEvent[] {
    const events: EngineEvent[] = [];
    if (!canTransition(this.sessionState, 'INTERRUPTED')) return events;
    if (this.sessionState === 'ACTIVE' || this.sessionState === 'END_PENDING') {
      const partial = this.flushPending(atMs, `interrupted: ${reason}`);
      if (partial) {
        const rep = this.toRepEvent(partial);
        this.partialCount += 1;
        this.lastPartial = rep;
        events.push({ type: 'REP_PARTIAL', rep, reason: `interrupted: ${reason}` });
      }
    }
    this.transition('INTERRUPTED');
    events.push({ type: 'INTERRUPTED', atMs, reason });
    return events;
  }

  cancel(): void {
    if (canTransition(this.sessionState, 'CANCELLED')) {
      this.tracker?.reset('cancelled');
      this.sessionState = 'CANCELLED';
    }
  }

  private flushPending(atMs: number, reason: string): RepDraft | null {
    if (!this.tracker) return null;
    const flush = (this.tracker as unknown as { flush?: (nowMs: number) => RepDraft | null }).flush;
    if (typeof flush !== 'function') return null;
    const draft = flush.call(this.tracker, atMs);
    this.tracker.reset(reason);
    return draft;
  }

  private createTracker(): RepTracker {
    const b = this.baseline;
    if (!b) throw new Error('No calibration baseline');
    switch (this.exercise) {
      case 'BACK_SQUAT':
        return new SquatTracker(
          {
            kneeAngle: b.kneeAngle as number,
            hipY: b.hipY as number,
            torsoPx: b.torsoPx,
            torsoAngle: b.torsoAngle,
          },
          this.config,
        );
      case 'FLAT_BENCH':
        return new BenchTracker(
          {
            elbowAngle: b.elbowAngle as number,
            wristY: b.wristY as number,
            torsoPx: b.torsoPx,
          },
          this.config,
        );
      case 'CONVENTIONAL_DEADLIFT':
        return new DeadliftTracker(
          {
            standingKneeAngle: b.kneeAngle,
            standingTorsoAngle: b.torsoAngle,
            torsoPx: b.torsoPx,
          },
          this.config,
        );
    }
  }

  private toRepEvent(draft: RepDraft): RepEvent {
    const index = this.attemptIndex++;
    const coverage: Record<string, number> = { overall: round3(draft.coverage) };
    for (const [metric, entry] of Object.entries(draft.metricCoverage)) {
      coverage[metric] = entry.total === 0 ? 0 : round3(entry.valid / entry.total);
    }
    const rep: RepEvent = {
      id: `${this.setId}:rep:${index}`,
      setId: this.setId,
      index,
      exercise: this.exercise,
      startMs: draft.startMs,
      ...(draft.turnMs !== null ? { turnMs: draft.turnMs } : {}),
      completionMs: draft.completionMs,
      ...(draft.endMs !== null ? { endMs: draft.endMs } : {}),
      phaseDurationsMs: draft.phaseDurationsMs,
      metrics: draft.metrics,
      coverage,
      partial: draft.partial,
      reviewRequired: draft.reviewRequired,
      ruleVersion: RULES_VERSION,
      modelVersion: this.modelVersion,
    };
    return rep;
  }

  private handleCompleted(draft: RepDraft, events: EngineEvent[]): void {
    const rep = this.toRepEvent(draft);
    this.totalReps += 1;
    this.lastRep = rep;
    this.lastRepCompletedAt = rep.completionMs;
    events.push({ type: 'REP_COMPLETED', rep });
    if (this.endProposed) {
      this.endProposed = false;
      if (this.sessionState === 'END_PENDING') this.transition('ACTIVE');
    }
    const drafts = this.observations.onRep(rep);
    for (const d of drafts) {
      const muted = this.quality.current.state !== 'GOOD';
      const cleaned = muted && d.allowedLiveCueId ? (() => { const { allowedLiveCueId: _drop, ...rest } = d; return rest; })() : d;
      const obs = makeObservation(this.setId, this.observationSeq++, cleaned);
      events.push({ type: 'OBSERVATION_CREATED', observation: obs });
    }
  }

  private handlePartial(draft: RepDraft, reason: string, events: EngineEvent[]): void {
    const rep = this.toRepEvent(draft);
    this.partialCount += 1;
    this.lastPartial = rep;
    events.push({ type: 'REP_PARTIAL', rep, reason });
  }

  ingest(sample: PoseSample): EngineEvent[] {
    const events: EngineEvent[] = [];
    if (
      this.sessionState !== 'CALIBRATING' &&
      this.sessionState !== 'ARMED' &&
      this.sessionState !== 'ACTIVE' &&
      this.sessionState !== 'END_PENDING'
    ) {
      return events;
    }

    // Discard duplicate or out-of-order samples: never process decreasing source time.
    if (this.lastRawT !== null && sample.sourceTimeMs <= this.lastRawT) return events;
    const gapMs = this.lastRawT === null ? 0 : sample.sourceTimeMs - this.lastRawT;

    if (gapMs > this.config.quality.maxGapMs) {
      // Never count through a gap. Preserve completed reps, mark pending as partial.
      if (this.tracker && (this.sessionState === 'ACTIVE' || this.sessionState === 'END_PENDING')) {
        const partial = this.flushPending(this.lastRawT ?? sample.sourceTimeMs, 'tracking gap');
        if (partial) this.handlePartial(partial, 'tracking gap', events);
      }
      this.tracker?.reset('gap');
      this.smoother.reset();
      this.quality.reset();
      if (this.sessionState === 'ACTIVE' || this.sessionState === 'END_PENDING') {
        this.awaitingAnchor = true;
      }
      events.push({ type: 'TRACKING_CHANGED', atMs: sample.sourceTimeMs, quality: this.quality.current });
    }

    this.lastRawT = sample.sourceTimeMs;
    const smoothed = this.smoother.smooth(sample);
    const derived = buildDerivedSample(smoothed, this.exercise, this.side, this.config.quality.minVisibility);
    const frameMarginOk = requiredPointsInsideFrame(
      sample,
      this.exercise,
      this.side,
      this.config.quality.frameMarginRatio,
    );
    const qual = this.quality.update(derived, frameMarginOk);
    if (qual.changed) {
      events.push({ type: 'TRACKING_CHANGED', atMs: sample.sourceTimeMs, quality: qual.quality });
    }

    if (this.sessionState === 'CALIBRATING') {
      this.handleCalibration(derived, qual.quality.state, sample, events);
      return events;
    }

    if (!this.tracker) return events;

    if (qual.quality.state === 'LOST' || !derived.complete) {
      if (qual.quality.state === 'LOST') {
        if (this.sessionState === 'ACTIVE' || this.sessionState === 'END_PENDING') {
          const partial = this.flushPending(sample.sourceTimeMs, 'tracking lost');
          if (partial) this.handlePartial(partial, 'tracking lost', events);
          this.awaitingAnchor = true;
        }
        this.tracker.reset('tracking lost');
      }
      return events;
    }

    const tick = this.tracker.update(derived);

    if (this.sessionState === 'ARMED') {
      if (this.awaitingAnchor) return events;
      if (tick.departed) {
        events.push(...this.beginActive(sample.sourceTimeMs, 'AUTO', false));
      }
      return events;
    }

    if (this.sessionState === 'ACTIVE' || this.sessionState === 'END_PENDING') {
      if (this.awaitingAnchor) {
        // Reacquired after a loss: wait for a stable anchor before accepting motion.
        if (tick.departed) {
          this.tracker.reset('motion during re-anchor');
          return events;
        }
        if (tick.atAnchor && tick.anchorSinceMs !== null && sample.sourceTimeMs - tick.anchorSinceMs >= 500) {
          this.awaitingAnchor = false;
        }
        return events;
      }

      if (tick.completed) {
        this.handleCompleted(tick.completed, events);
      }
      if (tick.partial) {
        this.handlePartial(tick.partial, 'incomplete movement', events);
      }

      if (this.opts.proposeAutoEnd && !this.endProposed && !tick.departed) {
        const atAnchor = tick.atAnchor && tick.completed === null;
        if (atAnchor) {
          const anchorRef = Math.max(
            this.lastRepCompletedAt ?? this.setStartMs ?? sample.sourceTimeMs,
            tick.anchorSinceMs ?? 0,
          );
          if (sample.sourceTimeMs - anchorRef >= this.config.autoEnd.inactivityMs) {
            this.endProposed = true;
            if (this.sessionState === 'ACTIVE') this.transition('END_PENDING');
            events.push({
              type: 'SET_END_PROPOSED',
              atMs: sample.sourceTimeMs,
              reason: 'No movement detected for a prolonged period and you are back at the starting position.',
            });
          }
        } else if (this.sessionState === 'END_PENDING' && !tick.completed) {
          this.transition('ACTIVE');
          this.endProposed = false;
        }
      }
    }

    return events;
  }

  private handleCalibration(
    derived: DerivedSample,
    qualityState: Quality['state'],
    sample: PoseSample,
    events: EngineEvent[],
  ): void {
    const result = this.calibrator.add(derived, qualityState);
    if (result.ready && result.baseline) {
      const baseline = result.baseline;
      this.baseline = baseline;
      this.calibrationValue = this.buildCalibration(baseline, sample);
      this.tracker = this.createTracker();
      this.transition('READY');
      this.invalidSinceMs = null;
      events.push({
        type: 'CALIBRATED',
        atMs: sample.sourceTimeMs,
        calibration: this.calibrationValue,
        baseline,
      });
      return;
    }

    if (result.baseline === null && qualityState !== 'GOOD') {
      if (this.invalidSinceMs === null) this.invalidSinceMs = sample.sourceTimeMs;
      if (
        sample.sourceTimeMs - this.invalidSinceMs >= 5000 &&
        !this.calibrationFailureEmitted
      ) {
        this.calibrationFailureEmitted = true;
        events.push({
          type: 'CALIBRATION_FAILED',
          atMs: sample.sourceTimeMs,
          reasons: result.reasons.length > 0 ? result.reasons : ['Tracking is not ready'],
        });
      }
    } else {
      this.invalidSinceMs = null;
      this.calibrationFailureEmitted = false;
    }

    const progress = Math.round(result.progress * 20) / 20;
    if (
      !this.lastCalibrationEvent ||
      this.lastCalibrationEvent.progress !== progress ||
      this.lastCalibrationEvent.reasons.join('|') !== result.reasons.join('|')
    ) {
      this.lastCalibrationEvent = { progress, reasons: result.reasons };
      this.calibrationReason = result.reasons;
      events.push({
        type: 'CALIBRATION_PROGRESS',
        progress,
        reasons: result.reasons,
      });
    }
  }

  private buildCalibration(b: CalibrationBaseline, sample: PoseSample): Calibration {
    return {
      id: `cal:${this.setId}`,
      exercise: this.exercise,
      source: sample.source,
      side: this.side,
      orientation:
        sample.frameWidth >= sample.frameHeight ? 'LANDSCAPE_LEFT' : 'PORTRAIT',
      roi: b.roi,
      torsoLengthPx: b.torsoPx,
      baselineAngles: {
        kneeAngle: b.kneeAngle,
        elbowAngle: b.elbowAngle,
        hipAngle: b.hipAngle,
        torsoAngle: b.torsoAngle,
      },
      anchor: {
        shoulderY: b.shoulderY,
        hipY: b.hipY,
        wristY: b.wristY,
        hipAboveKneeTorso: b.hipAboveKneeTorso,
      },
      quality: this.quality.current,
      modelVersion: this.modelVersion,
      createdAt: this.nowIso(),
    };
  }

  /** Calibration reasons from the most recent progress event. */
  get calibrationFeedback(): string[] {
    return this.calibrationReason;
  }
}


