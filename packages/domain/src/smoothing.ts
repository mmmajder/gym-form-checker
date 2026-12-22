import type { PoseSample } from '@asc/contracts';
import type { EngineConfig } from './config';

/**
 * Time-based exponential smoothing of normalized landmarks.
 *
 * - tau = 120 ms (configurable)
 * - resets on tracking gaps > 200 ms or subject change, so phases are never
 *   smoothed across a gap
 * - rep timing always uses raw sample timestamps, never the smoothed signal's
 *   frame count
 */
export class LandmarkSmoother {
  private readonly state = new Map<number, { x: number; y: number; z?: number }>();
  private lastT: number | null = null;
  private lastSubject: string | null = null;

  constructor(private readonly config: EngineConfig) {}

  reset(): void {
    this.state.clear();
    this.lastT = null;
    this.lastSubject = null;
  }

  smooth(sample: PoseSample): PoseSample {
    const gap = this.lastT === null ? 0 : sample.sourceTimeMs - this.lastT;
    if (
      gap > this.config.smoothing.resetGapMs ||
      gap < 0 ||
      (this.lastSubject !== null && sample.subjectId !== this.lastSubject)
    ) {
      this.state.clear();
    }
    this.lastT = sample.sourceTimeMs;
    this.lastSubject = sample.subjectId;

    if (sample.landmarks.length === 0) return sample;

    const tau = this.config.smoothing.tauMs;
    const alpha = gap <= 0 ? 1 : 1 - Math.exp(-gap / tau);
    const landmarks = sample.landmarks.map((lm) => {
      const prev = this.state.get(lm.id);
      if (!prev || alpha >= 1) {
        const next = { x: lm.x, y: lm.y, z: lm.z };
        this.state.set(lm.id, next);
        return lm;
      }
      const next = {
        x: prev.x + (lm.x - prev.x) * alpha,
        y: prev.y + (lm.y - prev.y) * alpha,
        z: lm.z !== undefined && prev.z !== undefined ? prev.z + (lm.z - prev.z) * alpha : lm.z,
      };
      this.state.set(lm.id, next);
      return { ...lm, x: next.x, y: next.y, ...(next.z !== undefined ? { z: next.z } : {}) };
    });

    return { ...sample, landmarks };
  }
}
