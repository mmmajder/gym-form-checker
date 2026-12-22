import type { Calibration, Exercise, PoseSample, Side } from '@asc/contracts';
import { MotionEngine, type EngineSnapshot } from '@asc/domain';
import { collectEngineEvents, type CollectResult } from './session';

export type FileRunResult = {
  calibration: Calibration | null;
  collected: CollectResult;
  started: boolean;
  ended: boolean;
  lastTimeMs: number;
  snapshot: EngineSnapshot;
  warnings: string[];
};

/**
 * Runs the shared MotionEngine over file pose samples in presentation-time
 * order. Calibration starts immediately; after CALIBRATED the engine is armed
 * and auto-starts on the first valid departure (manual start is unnecessary in
 * file mode). No live cues are emitted. Partial reps and observations are
 * preserved for review.
 */
export function runFilePoseSamples(args: {
  setId: string;
  exercise: Exercise;
  side: Side;
  samples: readonly PoseSample[];
}): FileRunResult {
  const warnings: string[] = [];
  const engine = new MotionEngine({
    setId: args.setId,
    exercise: args.exercise,
    side: args.side,
    proposeAutoEnd: false,
  });
  const ordered = [...args.samples].sort((a, b) => a.sourceTimeMs - b.sourceTimeMs);
  if (ordered.length === 0) {
    return {
      calibration: null,
      collected: {
        reps: [],
        partials: [],
        observations: [],
        detectedReps: 0,
        interrupted: false,
        endProposed: false,
        setStarted: false,
      },
      started: false,
      ended: false,
      lastTimeMs: 0,
      snapshot: engine.snapshot(),
      warnings: ['No frames were extracted from the selected range.'],
    };
  }
  const collected: CollectResult = {
    reps: [],
    partials: [],
    observations: [],
    detectedReps: 0,
    interrupted: false,
    endProposed: false,
    setStarted: false,
  };
  engine.startCalibration(0);
  let calibrated = false;
  let calibration: Calibration | null = null;
  let lastTimeMs = 0;
  for (const sample of ordered) {
    lastTimeMs = sample.sourceTimeMs;
    let events = engine.ingest(sample);
    collectEngineEvents(events, collected);
    if (!calibrated) {
      const calibratedEvent = events.find((e) => e.type === 'CALIBRATED');
      if (calibratedEvent && calibratedEvent.type === 'CALIBRATED') {
        calibrated = true;
        calibration = calibratedEvent.calibration;
        const armed = engine.arm();
        if (!armed.ok) warnings.push(armed.reason ?? 'Could not arm after calibration.');
      }
    }
    events = [];
  }
  if (!calibrated) {
    warnings.push('No stable calibration window was found. Ask for a clear side view holding the starting position.');
  } else if (!collected.setStarted) {
    warnings.push('Calibration succeeded but no clear repetition movement was detected.');
  }
  let ended = false;
  if (collected.setStarted && (engine.state === 'ACTIVE' || engine.state === 'END_PENDING')) {
    const endEvents = engine.endSet(lastTimeMs, 'end of imported clip');
    collectEngineEvents(endEvents, collected);
    ended = true;
  } else if (engine.state === 'ARMED') {
    engine.disarm();
  }
  return {
    calibration,
    collected,
    started: collected.setStarted,
    ended,
    lastTimeMs,
    snapshot: engine.snapshot(),
    warnings,
  };
}
