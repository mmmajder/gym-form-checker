import { describe, expect, it } from 'vitest';
import {
  angleDeg,
  angleFromVerticalDeg,
  clamp,
  distance,
  insideFrame,
  median,
  quantile,
  stdDev,
  torsoScaleRatio,
  verticalDeltaTorso,
} from '../src/geometry';

describe('geometry', () => {
  it('computes known angles at the vertex', () => {
    expect(angleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90, 6);
    expect(angleDeg({ x: -1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(180, 6);
    expect(angleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(0, 6);
    expect(angleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 })).toBeCloseTo(45, 6);
  });

  it('returns null for degenerate vectors instead of inventing a value', () => {
    expect(angleDeg({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeNull();
    expect(angleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeNull();
  });

  it('clamps cosine for nearly collinear inputs (no NaN)', () => {
    expect(angleDeg({ x: 1, y: 1e-9 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBe(0);
    expect(angleDeg({ x: -1, y: 1e-12 }, { x: 0, y: 0 }, { x: 1, y: 1e-12 })).toBeCloseTo(180, 4);
  });

  it('measures torso angle from image-up and respects mirroring', () => {
    // Standing upright: shoulder is above hip in image coords (smaller y).
    expect(angleFromVerticalDeg({ x: 0, y: 100 }, { x: 0, y: 0 })).toBeCloseTo(0, 6);
    // Leaning to +x (lifter facing right).
    expect(angleFromVerticalDeg({ x: 0, y: 100 }, { x: 50, y: 0 })).toBeCloseTo(26.565, 3);
    // Leaning to -x gives the opposite signed angle.
    expect(angleFromVerticalDeg({ x: 0, y: 100 }, { x: -50, y: 0 })).toBeCloseTo(-26.565, 3);
    expect(angleFromVerticalDeg({ x: 0, y: 100 }, { x: 0, y: 100 })).toBeNull();
  });

  it('uses pixel aspect for angles: same normalized points on a non-square frame', () => {
    // Normalized points form a 45° angle only if x and y are treated as square;
    // on a 1280x720 frame the pixel vectors are (640,0) and (0,360).
    const deg = angleDeg({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 });
    expect(deg).toBeNull();
    const a = { x: 0.7 * 1280, y: 0.5 * 720 };
    const b = { x: 0.5 * 1280, y: 0.5 * 720 };
    const c = { x: 0.5 * 1280, y: 0.7 * 720 };
    expect(angleDeg(a, b, c)).toBeCloseTo(90, 6);
    // Asymmetric case: d-b = (0.1*1280, 0.1*720) = (128, 72) pixels, so the angle
    // from the horizontal b->a vector is atan2(72, 128), not 45°.
    const d = { x: 0.6 * 1280, y: 0.6 * 720 };
    const expected = (Math.atan2(72, 128) * 180) / Math.PI;
    expect(angleDeg(a, b, d)).toBeCloseTo(expected, 6);
    expect(expected).not.toBeCloseTo(45, 1);
  });

  it('normalizes vertical displacement by torso length', () => {
    expect(verticalDeltaTorso(100, 130, 150)).toBeCloseTo(0.2, 9);
    expect(verticalDeltaTorso(100, 130, 0)).toBe(0);
  });

  it('checks torso scale against the short image dimension', () => {
    expect(torsoScaleRatio(100, 1280, 720)).toBeCloseTo(100 / 720, 9);
    expect(torsoScaleRatio(100, 720, 1280)).toBeCloseTo(100 / 720, 9);
    expect(torsoScaleRatio(100, 0, 720)).toBe(0);
  });

  it('checks the frame margin for readiness', () => {
    expect(insideFrame({ x: 0.5, y: 0.5 }, 0.03)).toBe(true);
    expect(insideFrame({ x: 0.02, y: 0.5 }, 0.03)).toBe(false);
    expect(insideFrame({ x: 0.98, y: 0.5 }, 0.03)).toBe(false);
    expect(insideFrame({ x: 0.03, y: 0.03 }, 0.03)).toBe(true);
  });

  it('computes statistics safely on empty and even-length inputs', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([], 0.5)).toBeNull();
    expect(stdDev([2, 2, 2])).toBe(0);
    expect(stdDev([])).toBe(0);
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(clamp(-1, 0, 1)).toBe(0);
  });
});
