import type { Exercise, Quality, QualityState } from '@asc/contracts';
import { metricIdsFor, type EngineConfig } from './config';
import type { DerivedSample } from './derive';
import { missingLandmarkNames } from './derive';
import { torsoScaleRatio } from './geometry';

export type QualityUpdate = {
  quality: Quality;
  changed: boolean;
  reacquired: boolean;
  /** True when this sample cannot be used for motion. */
  invalid: boolean;
};

/**
 * Tracking-quality gate.
 *
 * Quality is independent of the rep phase state machine: a brief pose loss
 * never restarts a workout, it suspends counting and metric production.
 */
export class QualityTracker {
  private state: QualityState = 'LOST';
  private reasons: string[] = ['waiting for pose'];
  private subjectId: string | null = null;
  private validSince: number | null = null;
  private invalidSince: number | null = null;
  private lastT: number | null = null;
  private lastReacquireAt: number | null = null;

  constructor(
    private readonly exercise: Exercise,
    private readonly config: EngineConfig,
  ) {}

  reset(): void {
    this.state = 'LOST';
    this.reasons = ['waiting for pose'];
    this.subjectId = null;
    this.validSince = null;
    this.invalidSince = null;
    this.lastT = null;
  }

  get current(): Quality {
    return {
      state: this.state,
      reasons: [...this.reasons],
      validMetricIds: this.validMetricIds,
      subjectId: this.subjectId,
    };
  }

  private validMetricIds: string[] = [];

  private minTorsoRatio(): number {
    return this.exercise === 'FLAT_BENCH' ? 0.06 : this.config.quality.minTorsoShortSideRatio;
  }

  update(sample: DerivedSample, frameMarginOk: boolean): QualityUpdate {
    const prevState = this.state;
    const gapMs = this.lastT === null ? 0 : sample.t - this.lastT;
    this.lastT = sample.t;

    const reasons: string[] = [];
    if (!sample.subjectId) reasons.push('no tracked subject');
    if (sample.missingRequired.length > 0) {
      reasons.push(`landmarks not visible: ${missingLandmarkNames(sample.missingRequired).join(', ')}`);
    }
    if (sample.torsoPx === null || sample.torsoPx <= 1) reasons.push('torso scale unavailable');
    else if (torsoScaleRatio(sample.torsoPx, sample.frameWidth, sample.frameHeight) < this.minTorsoRatio()) {
      reasons.push('subject too small or too far away');
    }
    if (!frameMarginOk) reasons.push('critical joints near frame edge');
    if (sample.torsoScale === 'UPPER_ARM') reasons.push('torso scale estimated from upper arm');

    const valid = reasons.length === 0;

    if (valid) {
      this.subjectId = sample.subjectId;
      this.invalidSince = null;
      if (this.validSince === null) this.validSince = sample.t;
      const stableMs = sample.t - this.validSince;
      const requiredStable =
        prevState === 'LOST' ? this.config.quality.reacquireMs : this.config.quality.limitedAfterMs;
      if (prevState !== 'GOOD' && stableMs >= requiredStable) {
        this.state = 'GOOD';
        this.lastReacquireAt = sample.t;
      } else if (prevState === 'GOOD') {
        this.state = 'GOOD';
      }
      this.reasons = sample.torsoScale === 'UPPER_ARM' ? ['torso scale estimated from upper arm'] : [];
      if (sample.torsoScale === 'UPPER_ARM') {
        // Usable, but not GOOD: torso-scaled metrics are less trustworthy.
        if (this.state === 'GOOD' && stableMs >= requiredStable) this.state = 'LIMITED';
      }
      this.validMetricIds = this.computeMetricIds(sample, this.state);
    } else {
      this.validSince = null;
      if (this.invalidSince === null) this.invalidSince = sample.t;
      const invalidMs = sample.t - this.invalidSince;
      if (invalidMs >= this.config.quality.lostAfterMs) this.state = 'LOST';
      else if (invalidMs >= this.config.quality.limitedAfterMs) this.state = 'LIMITED';
      // else keep previous state for sub-threshold blips
      this.reasons = reasons;
      this.validMetricIds = [];
    }

    const changed = prevState !== this.state;
    const reacquired =
      changed && this.state === 'GOOD' && (prevState === 'LOST' || prevState === 'LIMITED');
    return {
      quality: this.current,
      changed,
      reacquired,
      invalid: !valid,
    };
  }

  private computeMetricIds(sample: DerivedSample, state: QualityState): string[] {
    if (state === 'LOST') return [];
    const ids = new Set<string>();
    if (sample.complete) ids.add('repCount');
    if (sample.kneeAngle !== null) ids.add('kneeAngle');
    if (sample.elbowAngle !== null) ids.add('elbowAngle');
    if (sample.hipAngle !== null) ids.add('hipAngle');
    if (sample.torsoAngle !== null) ids.add('torsoAngle');
    if (sample.hipY !== null) ids.add('hipHeight');
    if (sample.wristY !== null) ids.add('wristPath');
    if (sample.shoulderY !== null && sample.hipY !== null) ids.add('shoulderHipRise');
    if (sample.hipY !== null && sample.kneeY !== null) ids.add('depthProxy');
    const known = new Set(metricIdsFor(this.exercise));
    return [...ids].filter((id) => known.has(id));
  }
}
