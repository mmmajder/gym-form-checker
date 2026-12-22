/**
 * Pure 2D geometry used by the movement engine.
 *
 * P0 judgments are made on the aspect-corrected image plane. MediaPipe
 * normalized coordinates are converted to pixel-space using the real frame
 * dimensions before any angle is computed, otherwise non-square frames distort
 * every joint angle.
 */

export type Vec2 = { x: number; y: number };

export const DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isFiniteVec(p: Vec2 | null | undefined): p is Vec2 {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function scale(a: Vec2, k: number): Vec2 {
  return { x: a.x * k, y: a.y * k };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function length(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Angle ABC in degrees at vertex B.
 * Returns null for degenerate vectors instead of inventing a value.
 */
export function angleDeg(a: Vec2, b: Vec2, c: Vec2): number | null {
  const ba = sub(a, b);
  const bc = sub(c, b);
  const lba = length(ba);
  const lbc = length(bc);
  if (lba < 1e-6 || lbc < 1e-6) return null;
  const cos = clamp(dot(ba, bc) / (lba * lbc), -1, 1);
  return Math.acos(cos) * DEG;
}

/**
 * Signed angle of a segment from image-up, in degrees.
 * Image coordinates have y increasing downward, so "up" is (0, -1).
 * 0° = upright, positive = tilted toward +x, negative = tilted toward -x.
 */
export function angleFromVerticalDeg(from: Vec2, to: Vec2): number | null {
  const d = sub(to, from);
  if (length(d) < 1e-6) return null;
  return Math.atan2(d.x, -d.y) * DEG;
}

/** Median of a numeric array; null for an empty array. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const lo = sorted[mid - 1];
  const hi = sorted[mid];
  return lo === undefined || hi === undefined ? null : (lo + hi) / 2;
}

export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function stdDev(values: readonly number[]): number {
  const m = mean(values);
  if (m === null) return 0;
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function quantile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo];
  const b = sorted[hi];
  if (a === undefined || b === undefined) return null;
  return a + (b - a) * (pos - lo);
}

/**
 * Converts normalized MediaPipe landmarks to pixel coordinates.
 * x is normalized by frame width, y by frame height.
 */
export function toPixels(
  p: { x: number; y: number },
  frameWidth: number,
  frameHeight: number,
): Vec2 {
  return { x: p.x * frameWidth, y: p.y * frameHeight };
}

/** Ratio of torso length to the short image dimension (readiness scale check). */
export function torsoScaleRatio(torsoLengthPx: number, frameWidth: number, frameHeight: number): number {
  const shortSide = Math.min(frameWidth, frameHeight);
  if (shortSide <= 0) return 0;
  return torsoLengthPx / shortSide;
}

/** Vertical displacement normalized by torso length. Positive = downward in image. */
export function verticalDeltaTorso(fromY: number, toY: number, torsoLengthPx: number): number {
  if (torsoLengthPx <= 0) return 0;
  return (toY - fromY) / torsoLengthPx;
}

/** True if the point lies inside the frame with a normalized margin. */
export function insideFrame(
  p: { x: number; y: number },
  marginRatio: number,
): boolean {
  return (
    p.x >= marginRatio &&
    p.x <= 1 - marginRatio &&
    p.y >= marginRatio &&
    p.y <= 1 - marginRatio
  );
}

export function linearRegressionSlope(xs: readonly number[], ys: readonly number[]): number | null {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const mx = mean(xs);
  const my = mean(ys);
  if (mx === null || my === null) return null;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === undefined) continue;
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  if (den < 1e-12) return null;
  return num / den;
}
