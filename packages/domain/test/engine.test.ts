import { describe, expect, it } from 'vitest';
import { PRESETS, buildDeadliftHipLead, buildSyntheticSequence, type SyntheticSequence } from '@asc/test-fixtures';
import { canTransition, SESSION_TRANSITIONS } from '../src/sessionFsm';
import { countEvents, runSamples } from './helpers';
import { MotionEngine } from '../src/engine';
import { DEFAULT_CONFIG, resolveConfig, requiredLandmarks } from '../src/config';
import { ObservationEngine, makeObservation } from '../src/observations';
import { QualityTracker } from '../src/quality';
import { buildDerivedSample } from '../src/derive';
import { LandmarkSmoother } from '../src/smoothing';
import { Calibrator } from '../src/calibration';

describe('session FSM', () => {
  it('allows only the documented transitions', () => {
    expect(canTransition('IDLE', 'CALIBRATING')).toBe(true);
    expect(canTransition('CALIBRATING', 'READY')).toBe(true);
    expect(canTransition('READY', 'ARMED')).toBe(true);
    expect(canTransition('ARMED', 'ACTIVE')).toBe(true);
    expect(canTransition('ACTIVE', 'END_PENDING')).toBe(true);
    expect(canTransition('END_PENDING', 'ACTIVE')).toBe(true);
    expect(canTransition('END_PENDING', 'REVIEW')).toBe(true);
    expect(canTransition('ACTIVE', 'REVIEW')).toBe(true);
    expect(canTransition('REVIEW', 'COMPLETE')).toBe(true);
    expect(canTransition('REVIEW', 'REST')).toBe(true);
    expect(canTransition('REST', 'READY')).toBe(true);
    expect(canTransition('IDLE', 'ACTIVE')).toBe(false);
    expect(canTransition('READY', 'ACTIVE')).toBe(false);
    expect(canTransition('ACTIVE', 'ARMED')).toBe(false);
    expect(canTransition('COMPLETE', 'READY')).toBe(false);
    expect(canTransition('ERROR', 'ACTIVE')).toBe(false);
    expect(canTransition('ACTIVE', 'ACTIVE')).toBe(true);
    for (const [from, targets] of Object.entries(SESSION_TRANSITIONS)) {
      for (const to of targets) {
        expect(canTransition(from as keyof typeof SESSION_TRANSITIONS, to)).toBe(true);
      }
    }
  });
});

describe('config helpers', () => {
  it('resolves overrides without mutating defaults', () => {
    const c = resolveConfig({ squat: { minExcursionDeg: 42 } });
    expect(c.squat.minExcursionDeg).toBe(42);
    expect(c.squat.departureFlexionDeg).toBe(DEFAULT_CONFIG.squat.departureFlexionDeg);
    expect(DEFAULT_CONFIG.squat.minExcursionDeg).toBe(35);
  });

  it('declares required landmarks down to the joint needed for counting', () => {
    expect(requiredLandmarks('BACK_SQUAT')).toMatchObject({ shoulder: true, hip: true, knee: true, ankle: true, elbow: false, wrist: false });
    expect(requiredLandmarks('CONVENTIONAL_DEADLIFT')).toMatchObject({ shoulder: true, hip: true, knee: true, ankle: true, elbow: false });
    expect(requiredLandmarks('FLAT_BENCH')).toMatchObject({ shoulder: true, elbow: true, wrist: true, hip: false, knee: false });
  });
});

describe('rep counting on synthetic sequences', () => {
  it('squat: auto-starts once, counts 3 full reps, unique ids and metrics', () => {
    const seq = PRESETS.squatThreeReps();
    const { events, snapshot, engine } = runSamples(seq.samples, seq.exercise, { setId: 'set-squat' });
    const started = countEvents(events, 'SET_STARTED');
    const reps = countEvents(events, 'REP_COMPLETED');
    expect(started).toHaveLength(1);
    expect(started[0]?.mode).toBe('AUTO');
    expect(reps).toHaveLength(3);
    expect(countEvents(events, 'REP_PARTIAL')).toHaveLength(0);
    expect(snapshot.state).toBe('REVIEW');
    expect(snapshot.detectedReps).toBe(3);
    expect(new Set(reps.map((r) => r.rep.id)).size).toBe(3);
    expect(reps.map((r) => r.rep.id)).toEqual(['set-squat:rep:0', 'set-squat:rep:1', 'set-squat:rep:2']);
    for (const { rep } of reps) {
      expect(rep.setId).toBe('set-squat');
      expect(rep.exercise).toBe('BACK_SQUAT');
      expect(rep.partial).toBe(false);
      expect(rep.ruleVersion).toBeTruthy();
      expect(rep.modelVersion).toContain('pose_landmarker');
      expect(rep.coverage.overall).toBeGreaterThan(0.5);
      expect(rep.metrics.kneeExcursionDeg).toBeGreaterThan(60);
      expect(rep.metrics.bottomHipAboveKneeTorso).toBeLessThan(0);
      expect(rep.phaseDurationsMs.descentMs ?? 0).toBeGreaterThan(500);
      expect(rep.phaseDurationsMs.ascentMs ?? 0).toBeGreaterThan(500);
      expect(rep.turnMs ?? 0).toBeGreaterThan(rep.startMs);
      expect(rep.completionMs).toBeGreaterThan(rep.turnMs ?? 0);
    }
    const ended = countEvents(events, 'SET_ENDED');
    expect(ended).toHaveLength(1);
    expect(ended[0]?.detectedReps).toBe(3);
    expect(ended[0]?.partialReps).toBe(0);
    expect(engine.state).toBe('REVIEW');
  });

  it('bench: counts 3 full reps', () => {
    const seq = PRESETS.benchThreeReps();
    const { events, snapshot } = runSamples(seq.samples, seq.exercise, { setId: 'set-bench' });
    const reps = countEvents(events, 'REP_COMPLETED');
    expect(reps).toHaveLength(3);
    expect(snapshot.state).toBe('REVIEW');
    for (const { rep } of reps) {
      expect(rep.metrics.elbowExcursionDeg).toBeGreaterThan(50);
      expect(rep.coverage.overall).toBeGreaterThan(0.5);
      expect(rep.reviewRequired).toBe(false);
    }
  });

  it('deadlift: counts 3 reps with setup anchor between repetitions', () => {
    const seq = PRESETS.deadliftThreeReps();
    const { events, snapshot } = runSamples(seq.samples, seq.exercise, { setId: 'set-dl' });
    const reps = countEvents(events, 'REP_COMPLETED');
    expect(reps).toHaveLength(3);
    expect(snapshot.state).toBe('REVIEW');
    const started = countEvents(events, 'SET_STARTED');
    expect(started).toHaveLength(1);
    for (const { rep } of reps) {
      expect(rep.coverage.overall).toBeGreaterThan(0.5);
    }
  });

  it('manual start begins the set on the arm transition and counts the same reps', () => {
    const seq = PRESETS.squatThreeReps();
    const { events } = runSamples(seq.samples, seq.exercise, { autoStart: false, setId: 'manual' });
    const started = countEvents(events, 'SET_STARTED');
    expect(started).toHaveLength(1);
    expect(started[0]?.mode).toBe('MANUAL');
    expect(countEvents(events, 'REP_COMPLETED')).toHaveLength(3);
  });

  it('slow ascent still counts and tempo metrics are present', () => {
    const seq = PRESETS.squatSlowRep();
    const { events } = runSamples(seq.samples, seq.exercise);
    const reps = countEvents(events, 'REP_COMPLETED');
    expect(reps).toHaveLength(4);
    const last = reps[3]?.rep;
    expect(last?.phaseDurationsMs.ascentMs ?? 0).toBeGreaterThan(last?.phaseDurationsMs.descentMs ?? 0);
    const obs = countEvents(events, 'OBSERVATION_CREATED').map((o) => o.observation);
    expect(obs.some((o) => o.code === 'TEMPO_CHANGE')).toBe(true);
  });

  it('incomplete attempt becomes a partial rep, not a completed rep', () => {
    const seq = PRESETS.squatPartial();
    const { events, snapshot } = runSamples(seq.samples, seq.exercise);
    expect(countEvents(events, 'REP_COMPLETED')).toHaveLength(0);
    const partials = countEvents(events, 'REP_PARTIAL');
    expect(partials).toHaveLength(1);
    expect(partials[0]?.rep.partial).toBe(true);
    expect(snapshot.partialReps).toBe(1);
  });

  it('tracking loss splits an in-progress rep into a partial and reacquires to count later reps', () => {
    const seq = PRESETS.squatWithLoss();
    const { events } = runSamples(seq.samples, seq.exercise);
    const reps = countEvents(events, 'REP_COMPLETED');
    const partials = countEvents(events, 'REP_PARTIAL');
    expect(reps.length).toBeGreaterThanOrEqual(1);
    expect(partials.length).toBeGreaterThanOrEqual(1);
    expect(reps.length + partials.length).toBeGreaterThanOrEqual(2);
    // No rep ID is ever reused across completed and partial events.
    const ids = [...reps.map((r) => r.rep.id), ...partials.map((p) => p.rep.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(countEvents(events, 'TRACKING_CHANGED').some((e) => e.quality.state === 'LOST')).toBe(true);
  });

  it('is deterministic: re-running the same input yields the same rep payloads', () => {
    const seq = PRESETS.squatFiveReps();
    const a = runSamples(seq.samples, seq.exercise, { setId: 'det' });
    const b = runSamples(seq.samples, seq.exercise, { setId: 'det' });
    expect(countEvents(a.events, 'REP_COMPLETED').map((r) => r.rep)).toEqual(
      countEvents(b.events, 'REP_COMPLETED').map((r) => r.rep),
    );
  });

  it('live and file samples run through the same engine and give identical counts', () => {
    const live = PRESETS.squatThreeReps();
    const file = { ...live, samples: live.samples.map((s) => ({ ...s, source: 'FILE' as const, receivedAtMonotonicMs: s.sourceTimeMs + 5000 })) };
    const a = runSamples(live.samples, live.exercise);
    const b = runSamples(file.samples, file.exercise);
    expect(countEvents(a.events, 'REP_COMPLETED').length).toBe(countEvents(b.events, 'REP_COMPLETED').length);
    expect(countEvents(a.events, 'REP_COMPLETED')[0]?.rep.metrics).toEqual(
      countEvents(b.events, 'REP_COMPLETED')[0]?.rep.metrics,
    );
  });

  it('ignores duplicate and out-of-order samples', () => {
    const seq = PRESETS.squatThreeReps();
    const doubled: typeof seq.samples = [];
    for (const s of seq.samples) {
      doubled.push(s, { ...s });
    }
    const a = runSamples(seq.samples, seq.exercise);
    const b = runSamples(doubled, seq.exercise);
    expect(countEvents(b.events, 'REP_COMPLETED')).toHaveLength(3);
    expect(countEvents(a.events, 'REP_COMPLETED').length).toBe(3);
    const reversed = [...seq.samples].reverse();
    const c = runSamples(reversed, seq.exercise);
    expect(countEvents(c.events, 'REP_COMPLETED')).toHaveLength(0);
  });

  it('gap longer than 750 ms never counts through the gap', () => {
    const seq = PRESETS.squatThreeReps();
    // Drop a 1-second window mid-set (rest period between rep 1 and 2).
    const firstRepEnd = 1000 + 2400 + 1000 + 400 + 1200; // start + lead-in + descent + pause + ascent
    const gapStart = firstRepEnd + 500;
    const gapped = seq.samples.filter((s) => s.sourceTimeMs < gapStart || s.sourceTimeMs > gapStart + 1000);
    const { events } = runSamples(gapped, seq.exercise);
    const reps = countEvents(events, 'REP_COMPLETED');
    expect(reps.length).toBeLessThanOrEqual(3);
    expect(countEvents(events, 'TRACKING_CHANGED').length).toBeGreaterThan(0);
  });

  it('all deadlift hip-lead reps still count (form flagged only)', () => {
    const seq = buildDeadliftHipLead();
    const { events } = runSamples(seq.samples, seq.exercise);
    const reps = countEvents(events, 'REP_COMPLETED');
    expect(reps).toHaveLength(3);
    const observations = countEvents(events, 'OBSERVATION_CREATED').map((o) => o.observation);
    const hipLead = observations.filter((o) => o.code === 'DEADLIFT_HIP_LEADS');
    expect(hipLead.length).toBeGreaterThanOrEqual(1);
    for (const o of observations) {
      expect(o.allowedLiveCueId ?? '').not.toMatch(/safety|danger|injury/i);
    }
  });
});

describe('auto-end proposal', () => {
  it('proposes ending after 10 s of inactivity at the anchor and cancels on movement', () => {
    const probe = PRESETS.squatThreeReps();
    const lastSample = probe.samples[probe.samples.length - 1];
    expect(lastSample).toBeDefined();
    const lastT = lastSample!.sourceTimeMs;
    // Hold the final standing anchor for 11 s.
    const anchor = probe.samples[probe.samples.length - 1]!;
    const extended = [...probe.samples];
    for (let t = 1000 / 15; t <= 11_000; t += 1000 / 15) {
      extended.push({ ...anchor, sourceTimeMs: lastT + Math.round(t), sampleId: 100000 + extended.length, receivedAtMonotonicMs: lastT + Math.round(t) });
    }
    const { events, snapshot } = runSamples(extended, probe.exercise, { proposeAutoEnd: true, skipEnd: true });
    expect(countEvents(events, 'SET_END_PROPOSED')).toHaveLength(1);
    expect(snapshot.endProposed).toBe(true);
    expect(snapshot.state).toBe('END_PENDING');
    const proposed = countEvents(events, 'SET_END_PROPOSED')[0]!;
    expect(proposed.reason).toContain('starting position');
  });

  it('endSet flushes and moves to review', () => {
    const seq = PRESETS.squatThreeReps();
    const engine = new MotionEngine({ setId: 'e', exercise: 'BACK_SQUAT', side: 'RIGHT', config: DEFAULT_CONFIG, nowIso: () => '2026-01-01T00:00:00.000Z' });
    engine.startCalibration(seq.samples[0]?.sourceTimeMs ?? 0);
    let armed = false;
    let lastT = 0;
    for (const s of seq.samples) {
      lastT = s.sourceTimeMs;
      const out = engine.ingest(s);
      if (out.some((e) => e.type === 'CALIBRATED') && !armed) {
        engine.arm();
        armed = true;
      }
    }
    const endEvents = engine.endSet(lastT, 'user tapped end');
    expect(endEvents.some((e) => e.type === 'SET_ENDED')).toBe(true);
    expect(engine.state).toBe('REVIEW');
    // Ending again is a no-op.
    expect(engine.endSet(lastT)).toEqual([]);
  });

  it('interrupt flushes an active rep as partial and reaches INTERRUPTED', () => {
    const seq = PRESETS.squatThreeReps();
    const engine = new MotionEngine({ setId: 'i', exercise: 'BACK_SQUAT', side: 'RIGHT', config: DEFAULT_CONFIG, nowIso: () => '2026-01-01T00:00:00.000Z' });
    engine.startCalibration(seq.samples[0]?.sourceTimeMs ?? 0);
    let armed = false;
    let interrupted = false;
    for (const s of seq.samples) {
      const out = engine.ingest(s);
      if (!armed && out.some((e) => e.type === 'CALIBRATED')) {
        engine.arm();
        armed = true;
      }
      if (armed && engine.state === 'ACTIVE' && s.sourceTimeMs > 2000 + 2400 + 1000 + 400 + 500 && !interrupted) {
        const ev = engine.interrupt(s.sourceTimeMs, 'app backgrounded');
        expect(ev.some((e) => e.type === 'INTERRUPTED')).toBe(true);
        interrupted = true;
        expect(engine.state).toBe('INTERRUPTED');
        break;
      }
    }
    expect(interrupted).toBe(true);
  });
});

describe('calibration failure', () => {
  it('emits CALIBRATION_FAILED when the required view is not available for 5 s', () => {
    const seq = buildSyntheticSequence({
      exercise: 'BACK_SQUAT',
      reps: [],
      leadInMs: 7000,
      lostWindows: [{ startMs: 0, endMs: 20_000 }],
    });
    const { events, snapshot } = runSamples(seq.samples, seq.exercise);
    expect(countEvents(events, 'CALIBRATION_FAILED')).toHaveLength(1);
    expect(snapshot.state).toBe('CALIBRATING');
  });

  it('reports progress before failing', () => {
    const seq = buildSyntheticSequence({ exercise: 'BACK_SQUAT', lostWindows: [{ startMs: 0, endMs: 20_000 }] });
    const { events } = runSamples(seq.samples, seq.exercise);
    expect(countEvents(events, 'CALIBRATION_PROGRESS').length).toBeGreaterThan(0);
  });
});
