import type { Exercise, QualityState } from '@asc/contracts';
import type { EngineConfig } from './config';
import type { DerivedSample } from './derive';
import { median, stdDev } from './geometry';

export type CalibrationBaseline = {
  torsoPx: number;
  kneeAngle: number | null;
  elbowAngle: number | null;
  hipAngle: number | null;
  torsoAngle: number | null;
  shoulderY: number | null;
  hipY: number | null;
  wristY: number | null;
  hipAboveKneeTorso: number | null;
  anchorTorsoAngle: number | null;
  roi: { x: number; y: number; width: number; height: number } | null;
  sampleCount: number;
};

export type CalibratorResult = {
  ready: boolean;
  baseline: CalibrationBaseline | null;
  reasons: string[];
  progress: number;
};

/**
 * Guided alignment check (not a mathematical camera calibration).
 * Waits for a stable, good-quality window in the exercise starting position,
 * then records the user's own baseline angles and reference scale.
 */
export class Calibrator {
  private samples: Array<{ t: number; d: DerivedSample }> = [];
  private windowStart: number | null = null;

  constructor(
    private readonly exercise: Exercise,
    private readonly config: EngineConfig,
  ) {}

  reset(): void {
    this.samples = [];
    this.windowStart = null;
  }

  add(sample: DerivedSample, quality: QualityState): CalibratorResult {
    const cfg = this.config.calibration;
    if (quality !== 'GOOD' || !sample.complete) {
      this.samples = [];
      this.windowStart = null;
      return this.result(false, null, ['Waiting for a clear view of all required landmarks'], 0);
    }
    if (this.windowStart === null) this.windowStart = sample.t;
    this.samples.push({ t: sample.t, d: sample });
    const cutoff = sample.t - cfg.stableWindowMs;
    this.samples = this.samples.filter((s) => s.t >= cutoff);
    const span = sample.t - (this.samples[0]?.t ?? sample.t);
    const progress = Math.min(1, span / cfg.stableWindowMs);
    if (this.samples.length < cfg.minSamples || span < cfg.stableWindowMs) {
      return this.result(false, null, ['Hold still in the starting position'], progress);
    }

    const baseline = this.computeBaseline();
    if (!baseline) return this.result(false, null, ['Hold still in the starting position'], progress);

    const problems = this.validateBaseline(baseline, sample);
    if (problems.length > 0) {
      return this.result(false, null, problems, 1);
    }
    return this.result(true, baseline, [], 1);
  }

  private result(
    ready: boolean,
    baseline: CalibrationBaseline | null,
    reasons: string[],
    progress: number,
  ): CalibratorResult {
    return { ready, baseline, reasons, progress };
  }

  private computeBaseline(): CalibrationBaseline | null {
    const ds = this.samples.map((s) => s.d);
    const torso = ds.map((d) => d.torsoPx).filter((v): v is number => v !== null);
    const torsoPx = median(torso);
    if (torsoPx === null || torsoPx <= 1) return null;
    const numbers = (values: Array<number | null>): number[] =>
      values.filter((v): v is number => v !== null);
    const knee = numbers(ds.map((d) => d.kneeAngle));
    const elbow = numbers(ds.map((d) => d.elbowAngle));
    const hip = numbers(ds.map((d) => d.hipAngle));
    const torsoAngle = numbers(ds.map((d) => d.torsoAngle));
    const hipAboveKnee = numbers(
      ds.map((d) =>
        d.hipY !== null && d.kneeY !== null ? (d.kneeY - d.hipY) / torsoPx : null,
      ),
    );
    const xs: number[] = [];
    const ys: number[] = [];
    for (const d of ds) {
      for (const p of Object.values(d.normalized)) {
        if (p) {
          xs.push(p.x);
          ys.push(p.y);
        }
      }
    }
    const minX = xs.length > 0 ? Math.min(...xs) : 0;
    const maxX = xs.length > 0 ? Math.max(...xs) : 0;
    const minY = ys.length > 0 ? Math.min(...ys) : 0;
    const maxY = ys.length > 0 ? Math.max(...ys) : 0;
    const roi =
      xs.length > 0
        ? {
            x: Math.max(0, minX - 0.05),
            y: Math.max(0, minY - 0.05),
            width: Math.min(1, maxX + 0.05) - Math.max(0, minX - 0.05),
            height: Math.min(1, maxY + 0.05) - Math.max(0, minY - 0.05),
          }
        : null;
    return {
      torsoPx,
      roi,
      kneeAngle: median(knee),
      elbowAngle: median(elbow),
      hipAngle: median(hip),
      torsoAngle: median(torsoAngle),
      shoulderY: median(numbers(ds.map((d) => d.shoulderY))),
      hipY: median(numbers(ds.map((d) => d.hipY))),
      wristY: median(numbers(ds.map((d) => d.wristY))),
      hipAboveKneeTorso: median(hipAboveKnee),
      anchorTorsoAngle: median(torsoAngle),
      sampleCount: ds.length,
    };
  }

  private validateBaseline(b: CalibrationBaseline, sample: DerivedSample): string[] {
    const problems: string[] = [];
    const ds = this.samples.map((s) => s.d);
    const torsoPxRange = ds.map((d) => d.torsoPx ?? b.torsoPx);
    const torsoCv = stdDev(torsoPxRange) / b.torsoPx;
    if (torsoCv > 0.15) problems.push('View is moving — secure the phone or step back');

    switch (this.exercise) {
      case 'BACK_SQUAT': {
        if (b.kneeAngle === null) return ['Knee is not visible — adjust framing'];
        if (b.kneeAngle < this.config.squat.minBaselineKneeAngle) {
          problems.push('Stand tall in the starting position with knees extended');
        }
        if (b.torsoAngle !== null && Math.abs(b.torsoAngle) > 35) {
          problems.push('Camera should be a side view of the lifter');
        }
        const kneeValues = ds.map((d) => d.kneeAngle).filter((v): v is number => v !== null);
        if (kneeValues.length >= 3 && (Math.max(...kneeValues) - Math.min(...kneeValues)) > 12) {
          problems.push('Hold still in the starting position');
        }
        break;
      }
      case 'FLAT_BENCH': {
        if (b.elbowAngle === null) return ['Shoulder, elbow and wrist are not all visible — adjust framing'];
        if (b.elbowAngle < this.config.bench.minBaselineElbowAngle) {
          problems.push('Start from the top position with the elbow extended');
        }
        const elbowValues = ds.map((d) => d.elbowAngle).filter((v): v is number => v !== null);
        if (elbowValues.length >= 3 && Math.max(...elbowValues) - Math.min(...elbowValues) > 12) {
          problems.push('Hold still in the starting position');
        }
        break;
      }
      case 'CONVENTIONAL_DEADLIFT': {
        if (b.kneeAngle === null) return ['Knee is not visible — adjust framing'];
        if (b.kneeAngle < 140 || (b.hipAngle !== null && b.hipAngle < 140)) {
          problems.push('Stand tall (unloaded) so a standing baseline can be recorded');
        }
        break;
      }
    }
    if (sample.torsoScale === 'UPPER_ARM') {
      problems.push('Torso not visible — framing needs torso, hip and leg landmarks');
    }
    return [...new Set(problems)];
  }
}
