import type { Exercise } from '@asc/contracts';

/**
 * Versioned engineering thresholds.
 *
 * These are *starting values for testing*, not validated coaching standards,
 * physiological bounds or safety limits. They are relative to the user's own
 * calibrated baseline wherever possible, and must be re-validated against the
 * labelled corpus described in docs/validation.md.
 */
export const CONFIG_VERSION = 'engine-config-v1';

export type EngineConfig = {
  version: string;
  quality: {
    minVisibility: number;
    limitedAfterMs: number;
    lostAfterMs: number;
    reacquireMs: number;
    frameMarginRatio: number;
    minTorsoShortSideRatio: number;
    maxGapMs: number;
  };
  smoothing: { tauMs: number; resetGapMs: number };
  calibration: { stableWindowMs: number; minSamples: number };
  autoStart: { prerollMs: number; setupStableMs: number };
  autoEnd: { inactivityMs: number; anchorToleranceDeg: number };
  squat: {
    minBaselineKneeAngle: number;
    departureFlexionDeg: number;
    departureHipDescentTorso: number;
    minExcursionDeg: number;
    minExcursionTorso: number;
    partialMinExcursionDeg: number;
    returnKneeToleranceDeg: number;
    returnHipToleranceTorso: number;
    turnReversalDeg: number;
    turnReversalTorso: number;
    dwellMs: number;
    minRepMs: number;
  };
  bench: {
    minBaselineElbowAngle: number;
    departureFlexionDeg: number;
    minExcursionDeg: number;
    partialMinExcursionDeg: number;
    returnElbowToleranceDeg: number;
    returnWristToleranceTorso: number;
    turnReversalDeg: number;
    dwellMs: number;
    minRepMs: number;
  };
  deadlift: {
    departureRiseTorso: number;
    topRiseTorso: number;
    topKneeToleranceDeg: number;
    returnTorso: number;
    dwellMs: number;
    minRepMs: number;
    hipLeadTorso: number;
    hipLeadHoldMs: number;
  };
  observations: {
    rangeVariationRatio: number;
    tempoRatio: number;
    depthMarginTorso: number;
    torsoVariationDeg: number;
    bottomVariationDeg: number;
    minComparableReps: number;
    minCoverage: number;
  };
  cues: {
    maxDurationMs: number;
    formCueCooldownMs: number;
    duplicateSuppressionMs: number;
    maxQueueAgeMs: number;
  };
};

export const DEFAULT_CONFIG: EngineConfig = {
  version: CONFIG_VERSION,
  quality: {
    minVisibility: 0.65,
    limitedAfterMs: 300,
    lostAfterMs: 750,
    reacquireMs: 1000,
    frameMarginRatio: 0.03,
    minTorsoShortSideRatio: 0.12,
    maxGapMs: 750,
  },
  smoothing: { tauMs: 120, resetGapMs: 200 },
  calibration: { stableWindowMs: 1000, minSamples: 8 },
  autoStart: { prerollMs: 1500, setupStableMs: 500 },
  autoEnd: { inactivityMs: 10_000, anchorToleranceDeg: 20 },
  squat: {
    minBaselineKneeAngle: 140,
    departureFlexionDeg: 20,
    departureHipDescentTorso: 0.12,
    minExcursionDeg: 35,
    minExcursionTorso: 0.2,
    partialMinExcursionDeg: 8,
    returnKneeToleranceDeg: 15,
    returnHipToleranceTorso: 0.12,
    turnReversalDeg: 3,
    turnReversalTorso: 0.02,
    dwellMs: 150,
    minRepMs: 400,
  },
  bench: {
    minBaselineElbowAngle: 130,
    departureFlexionDeg: 20,
    minExcursionDeg: 35,
    partialMinExcursionDeg: 8,
    returnElbowToleranceDeg: 15,
    returnWristToleranceTorso: 0.12,
    turnReversalDeg: 3,
    dwellMs: 150,
    minRepMs: 400,
  },
  deadlift: {
    departureRiseTorso: 0.1,
    topRiseTorso: 0.25,
    topKneeToleranceDeg: 20,
    returnTorso: 0.12,
    dwellMs: 150,
    minRepMs: 400,
    hipLeadTorso: 0.15,
    // Hold threshold is a starting engineering value; 100 ms tolerates 15 Hz sampling (2 frames).
    hipLeadHoldMs: 100,
  },
  observations: {
    rangeVariationRatio: 0.8,
    tempoRatio: 1.35,
    depthMarginTorso: 0.08,
    torsoVariationDeg: 15,
    bottomVariationDeg: 10,
    minComparableReps: 3,
    minCoverage: 0.8,
  },
  cues: {
    maxDurationMs: 2000,
    formCueCooldownMs: 8000,
    duplicateSuppressionMs: 20_000,
    maxQueueAgeMs: 1500,
  },
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function resolveConfig(overrides?: DeepPartial<EngineConfig>): EngineConfig {
  if (!overrides) return DEFAULT_CONFIG;
  const merge = <T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T => {
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(patch)) {
      const current = out[key];
      if (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        current !== null &&
        typeof current === 'object'
      ) {
        out[key] = merge(current as Record<string, unknown>, value as Record<string, unknown>);
      } else if (value !== undefined) {
        out[key] = value;
      }
    }
    return out as T;
  };
  return merge(DEFAULT_CONFIG as unknown as Record<string, unknown>, overrides) as unknown as EngineConfig;
}

/** Required landmarks for counting, by exercise (near side). */
export function requiredLandmarks(exercise: Exercise): {
  shoulder: boolean;
  elbow: boolean;
  wrist: boolean;
  hip: boolean;
  knee: boolean;
  ankle: boolean;
} {
  switch (exercise) {
    case 'BACK_SQUAT':
    case 'CONVENTIONAL_DEADLIFT':
      return { shoulder: true, elbow: false, wrist: false, hip: true, knee: true, ankle: true };
    case 'FLAT_BENCH':
      return { shoulder: true, elbow: true, wrist: true, hip: false, knee: false, ankle: false };
  }
}

/** Metrics that can be produced when their landmarks are available. */
export function metricIdsFor(exercise: Exercise): string[] {
  switch (exercise) {
    case 'BACK_SQUAT':
      return ['repCount', 'kneeAngle', 'hipHeight', 'torsoAngle', 'depthProxy', 'tempo'];
    case 'FLAT_BENCH':
      return ['repCount', 'elbowAngle', 'wristPath', 'tempo'];
    case 'CONVENTIONAL_DEADLIFT':
      return ['repCount', 'shoulderHipRise', 'kneeAngle', 'torsoAngle', 'tempo'];
  }
}
