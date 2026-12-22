import type { Exercise, Landmark, PoseSample, Side } from '@asc/contracts';
import {
  angleDeg,
  angleFromVerticalDeg,
  distance,
  insideFrame,
  isFiniteVec,
  type Vec2,
} from './geometry';
import { LANDMARK_NAMES, LM } from './landmarks';
import { requiredLandmarks } from './config';

export type PointKey = 'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle' | 'footIndex';

export type DerivedSample = {
  sampleId: number;
  t: number;
  source: 'LIVE' | 'FILE';
  frameWidth: number;
  frameHeight: number;
  subjectId: string | null;
  points: Partial<Record<PointKey, Vec2>>;
  /** Normalized landmark coordinates for overlay rendering (upright image plane). */
  normalized: Partial<Record<PointKey, Vec2>>;
  missing: number[];
  /** Missing landmarks that are required for this exercise. */
  missingRequired: number[];
  torsoPx: number | null;
  torsoScale: 'TORSO' | 'UPPER_ARM' | 'NONE';
  kneeAngle: number | null;
  elbowAngle: number | null;
  hipAngle: number | null;
  torsoAngle: number | null;
  /** Pixel y positions (y grows downward). */
  hipY: number | null;
  shoulderY: number | null;
  kneeY: number | null;
  wristY: number | null;
  /** All required landmarks present and confidence acceptable. */
  complete: boolean;
};

const SIDE_INDEX: Record<Side, Record<'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle' | 'footIndex', number>> = {
  LEFT: {
    shoulder: LM.LEFT_SHOULDER,
    elbow: LM.LEFT_ELBOW,
    wrist: LM.LEFT_WRIST,
    hip: LM.LEFT_HIP,
    knee: LM.LEFT_KNEE,
    ankle: LM.LEFT_ANKLE,
    footIndex: LM.LEFT_FOOT_INDEX,
  },
  RIGHT: {
    shoulder: LM.RIGHT_SHOULDER,
    elbow: LM.RIGHT_ELBOW,
    wrist: LM.RIGHT_WRIST,
    hip: LM.RIGHT_HIP,
    knee: LM.RIGHT_KNEE,
    ankle: LM.RIGHT_ANKLE,
    footIndex: LM.RIGHT_FOOT_INDEX,
  },
};

function landmarkById(landmarks: readonly Landmark[], id: number): Landmark | undefined {
  return landmarks.find((l) => l.id === id);
}

/** A landmark is usable when coordinates are finite and supplied confidences pass. */
export function isUsable(lm: Landmark | undefined, minVisibility: number): lm is Landmark {
  if (!lm) return false;
  if (!Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return false;
  // Absent confidence fields are treated as unknown, never inferred.
  if (lm.visibility !== undefined && lm.visibility < minVisibility) return false;
  if (lm.presence !== undefined && lm.presence < minVisibility) return false;
  return true;
}

export function buildDerivedSample(
  sample: PoseSample,
  exercise: Exercise,
  side: Side,
  minVisibility: number,
): DerivedSample {
  const indices = SIDE_INDEX[side];
  const points: Partial<Record<PointKey, Vec2>> = {};
  const normalized: Partial<Record<PointKey, Vec2>> = {};
  const missing: number[] = [];

  for (const key of Object.keys(indices) as Array<keyof typeof indices>) {
    const id = indices[key];
    const lm = landmarkById(sample.landmarks, id);
    if (!isUsable(lm, minVisibility)) {
      missing.push(id);
      continue;
    }
    const p = { x: lm.x * sample.frameWidth, y: lm.y * sample.frameHeight };
    if (!isFiniteVec(p)) {
      missing.push(id);
      continue;
    }
    points[key] = p;
    normalized[key] = { x: lm.x, y: lm.y };
  }

  const shoulder = points.shoulder;
  const hip = points.hip;
  const knee = points.knee;
  const ankle = points.ankle;
  const elbow = points.elbow;
  const wrist = points.wrist;

  let torsoPx: number | null = shoulder && hip ? distance(shoulder, hip) : null;
  let torsoScale: DerivedSample['torsoScale'] = torsoPx && torsoPx > 1 ? 'TORSO' : 'NONE';
  if ((torsoPx === null || torsoPx < 1) && shoulder && elbow) {
    // Bench setups can hide the hip; fall back transparently to an upper-arm scale.
    torsoPx = distance(shoulder, elbow) * 1.8;
    torsoScale = torsoPx > 1 ? 'UPPER_ARM' : 'NONE';
  }

  const kneeAngle = hip && knee && ankle ? angleDeg(hip, knee, ankle) : null;
  const elbowAngle = shoulder && elbow && wrist ? angleDeg(shoulder, elbow, wrist) : null;
  const hipAngle = shoulder && hip && knee ? angleDeg(shoulder, hip, knee) : null;
  const torsoAngle = shoulder && hip ? angleFromVerticalDeg(hip, shoulder) : null;

  const req = requiredLandmarks(exercise);
  const requiredIds = new Set<number>();
  if (req.shoulder) requiredIds.add(indices.shoulder);
  if (req.elbow) requiredIds.add(indices.elbow);
  if (req.wrist) requiredIds.add(indices.wrist);
  if (req.hip) requiredIds.add(indices.hip);
  if (req.knee) requiredIds.add(indices.knee);
  if (req.ankle) requiredIds.add(indices.ankle);
  const missingRequired = missing.filter((id) => requiredIds.has(id));
  const complete =
    (!req.shoulder || !!shoulder) &&
    (!req.elbow || !!elbow) &&
    (!req.wrist || !!wrist) &&
    (!req.hip || !!hip) &&
    (!req.knee || !!knee) &&
    (!req.ankle || !!ankle) &&
    torsoPx !== null &&
    torsoPx > 1;

  return {
    sampleId: sample.sampleId,
    t: sample.sourceTimeMs,
    source: sample.source,
    frameWidth: sample.frameWidth,
    frameHeight: sample.frameHeight,
    subjectId: sample.subjectId,
    points,
    normalized,
    missing,
    missingRequired,
    torsoPx,
    torsoScale,
    kneeAngle,
    elbowAngle,
    hipAngle,
    torsoAngle,
    hipY: hip?.y ?? null,
    shoulderY: shoulder?.y ?? null,
    kneeY: knee?.y ?? null,
    wristY: wrist?.y ?? null,
    complete,
  };
}

export function missingLandmarkNames(ids: readonly number[]): string[] {
  return ids.map((id) => LANDMARK_NAMES[id] ?? `landmark ${id}`);
}

/** All required landmarks inside the frame margin (readiness, not angle validity). */
export function requiredPointsInsideFrame(
  sample: PoseSample,
  exercise: Exercise,
  side: Side,
  marginRatio: number,
): boolean {
  const req = requiredLandmarks(exercise);
  const indices = SIDE_INDEX[side];
  const keys: Array<keyof typeof indices> = [];
  if (req.shoulder) keys.push('shoulder');
  if (req.elbow) keys.push('elbow');
  if (req.wrist) keys.push('wrist');
  if (req.hip) keys.push('hip');
  if (req.knee) keys.push('knee');
  if (req.ankle) keys.push('ankle');
  for (const key of keys) {
    const lm = landmarkById(sample.landmarks, indices[key]);
    if (!lm || !insideFrame(lm, marginRatio)) return false;
  }
  return true;
}
