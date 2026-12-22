import type { PoseSample } from '@asc/contracts';
import { MotionEngine, type EngineEvent, type EngineOptions, type EngineSnapshot } from '../src/engine';
import { DEFAULT_CONFIG, type EngineConfig } from '../src/config';

export type RunResult = {
  engine: MotionEngine;
  events: EngineEvent[];
  snapshot: EngineSnapshot;
};

export type RunOptions = {
  setId?: string;
  autoStart?: boolean;
  /** Start manually as soon as calibration completes (default true when autoStart=false). */
  manualStart?: boolean;
  proposeAutoEnd?: boolean;
  config?: EngineConfig;
  /** Stop feeding after this source time (inclusive) and end the set. */
  stopAtMs?: number;
  /** Do not call endSet (to inspect mid-set state). */
  skipEnd?: boolean;
};

export function runSamples(samples: readonly PoseSample[], exercise: EngineOptions['exercise'], opts: RunOptions = {}): RunResult {
  const engine = new MotionEngine({
    setId: opts.setId ?? 'set-test',
    exercise,
    side: 'RIGHT',
    config: opts.config ?? DEFAULT_CONFIG,
    proposeAutoEnd: opts.proposeAutoEnd ?? false,
    nowIso: () => '2026-01-01T00:00:00.000Z',
  });
  const events: EngineEvent[] = [];
  let calibrated = false;
  let started = false;
  let lastT = 0;
  engine.startCalibration(samples[0]?.sourceTimeMs ?? 0);
  for (const sample of samples) {
    if (opts.stopAtMs !== undefined && sample.sourceTimeMs > opts.stopAtMs) break;
    lastT = sample.sourceTimeMs;
    const out = engine.ingest(sample);
    events.push(...out);
    for (const e of out) {
      if (e.type === 'CALIBRATED' && !calibrated) {
        calibrated = true;
        if (opts.autoStart !== false) {
          engine.arm();
        }
      }
    }
    if (calibrated && opts.autoStart === false && opts.manualStart !== false && !started) {
      engine.arm();
      started = true;
      events.push(...engine.startManual(sample.sourceTimeMs));
    }
  }
  if (!opts.skipEnd) {
    events.push(...engine.endSet(lastT));
  }
  return { engine, events, snapshot: engine.snapshot() };
}

export function countEvents<T extends EngineEvent['type']>(
  events: readonly EngineEvent[],
  type: T,
): Array<Extract<EngineEvent, { type: T }>> {
  return events.filter((e): e is Extract<EngineEvent, { type: T }> => e.type === type);
}
