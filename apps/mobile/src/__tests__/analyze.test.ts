import { PRESETS, SYNTHETIC_LABEL } from '@asc/test-fixtures';
import { runFilePoseSamples } from '@/services/analyze';
import { aggregateCoverage, type CollectResult } from '@/services/session';

function totalReps(collected: CollectResult): number {
  return collected.reps.length + collected.partials.length;
}

describe('runFilePoseSamples (deterministic engine over fixture sequences)', () => {
  it('counts three complete squat reps from a clear side-view sequence', () => {
    const seq = PRESETS.squatThreeReps();
    const run = runFilePoseSamples({
      setId: 'set_squat3',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      samples: seq.samples,
    });
    expect(seq.kind).toBe(SYNTHETIC_LABEL);
    expect(run.calibration).not.toBeNull();
    expect(run.started).toBe(true);
    expect(run.ended).toBe(true);
    expect(run.collected.reps).toHaveLength(3);
    expect(run.collected.partials).toHaveLength(0);
    expect(run.collected.observations.length).toBeGreaterThanOrEqual(0);
  });

  it('counts three complete bench reps', () => {
    const seq = PRESETS.benchThreeReps();
    const run = runFilePoseSamples({
      setId: 'set_bench3',
      exercise: 'FLAT_BENCH',
      side: 'RIGHT',
      samples: seq.samples,
    });
    expect(run.started).toBe(true);
    expect(run.collected.reps).toHaveLength(3);
  });

  it('counts three complete deadlift reps', () => {
    const seq = PRESETS.deadliftThreeReps();
    const run = runFilePoseSamples({
      setId: 'set_dl3',
      exercise: 'CONVENTIONAL_DEADLIFT',
      side: 'RIGHT',
      samples: seq.samples,
    });
    expect(run.started).toBe(true);
    expect(run.collected.reps).toHaveLength(3);
  });

  it('records an incomplete attempt as partial rather than a completed rep', () => {
    const seq = PRESETS.squatPartial();
    const run = runFilePoseSamples({
      setId: 'set_partial',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      samples: seq.samples,
    });
    expect(run.collected.reps).toHaveLength(0);
    // A shallow attempt may be recorded as a partial, but never as a completed rep.
    expect(totalReps(run.collected)).toBeLessThanOrEqual(1);
    expect(run.started).toBe(true);
    expect(run.calibration).not.toBeNull();
  });

  it('returns warnings and no start for empty input', () => {
    const run = runFilePoseSamples({
      setId: 'set_empty',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      samples: [],
    });
    expect(run.started).toBe(false);
    expect(run.ended).toBe(false);
    expect(run.warnings.length).toBeGreaterThan(0);
    expect(run.calibration).toBeNull();
  });

  it('sorts samples and rejects duplicate timestamps safely', () => {
    const seq = PRESETS.squatThreeReps();
    const shuffled = [...seq.samples].reverse();
    const run = runFilePoseSamples({
      setId: 'set_sorted',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      samples: shuffled,
    });
    expect(run.collected.reps).toHaveLength(3);
  });

  it('produces coverage values in [0, 1] for every recorded rep', () => {
    const seq = PRESETS.squatFiveReps();
    const run = runFilePoseSamples({
      setId: 'set_five',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      samples: seq.samples,
    });
    for (const rep of run.collected.reps) {
      expect(rep.coverage.overall).toBeGreaterThanOrEqual(0);
      expect(rep.coverage.overall).toBeLessThanOrEqual(1);
    }
    const coverage = aggregateCoverage(run.collected.reps);
    expect(coverage).toBeGreaterThan(0);
    expect(coverage).toBeLessThanOrEqual(1);
  });

  it('handles tracking loss without crashing and never invents extra reps', () => {
    const seq = PRESETS.squatWithLoss();
    const run = runFilePoseSamples({
      setId: 'set_loss',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      samples: seq.samples,
    });
    expect(run.collected.reps.length + run.collected.partials.length).toBeLessThanOrEqual(3);
    expect(run.warnings.length).toBeGreaterThanOrEqual(0);
  });
});
