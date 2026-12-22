import { PRESETS } from '@asc/test-fixtures';
import type { PoseSample } from '@asc/contracts';
import { LiveController } from '@/services/liveController';
import { createFixturePoseProvider } from '@/providers/fixturePose';
import type { CuePlayer, RawPoseFrame } from '@/providers/types';

function toFrame(sample: PoseSample): RawPoseFrame {
  return {
    timestampMs: sample.sourceTimeMs,
    width: sample.frameWidth,
    height: sample.frameHeight,
    rotationDeg: sample.rotationDeg,
    subjectId: sample.subjectId,
    landmarks: sample.landmarks,
  };
}

class FakeCuePlayer implements CuePlayer {
  muted = false;
  readonly cues: Array<{ priority: string; cueId: string; text: string; token?: string }> = [];
  readonly phases: string[] = [];
  trackingLostCount = 0;
  private listeners = new Set<(cue: { cueId: string; text: string }) => void>();

  enqueueText(priority: 'STOP_MUTE' | 'TRACKING' | 'COUNT' | 'COACHING' | 'REST', cueId: string, text: string, phaseToken?: string): void {
    this.cues.push({ priority, cueId, text, ...(phaseToken ? { token: phaseToken } : {}) });
    for (const listener of this.listeners) listener({ cueId, text });
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
  }
  stopAll(): void {}
  onPhaseChanged(phaseToken: string): void {
    this.phases.push(phaseToken);
  }
  onTrackingLost(): void {
    this.trackingLostCount += 1;
  }
  onCueStarted(listener: (cue: { cueId: string; text: string }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  dispose(): void {
    this.listeners.clear();
  }
  snapshot(): { queued: number; speaking: boolean; muted: boolean } {
    return { queued: 0, speaking: false, muted: this.muted };
  }
}

function runSequence(
  samples: readonly PoseSample[],
  options: { autoEnd?: boolean; endManual?: boolean; onFrame?: (c: LiveController, index: number) => void } = {},
) {
  const cuePlayer = new FakeCuePlayer();
  const controller = new LiveController({
    setId: 'set_live_test',
    exercise: 'BACK_SQUAT',
    side: 'RIGHT',
    cuePlayer,
  });
  controller.startCalibration();
  let armed = false;
  let started = false;
  samples.forEach((sample, index) => {
    controller.ingestFrame(toFrame(sample));
    if (!armed && controller.getState().calibrated) {
      if (controller.arm()) armed = true;
    }
    if (armed && !started && controller.getEngineState() === 'ARMED') {
      started = controller.startManual();
    }
    options.onFrame?.(controller, index);
  });
  return { controller, cuePlayer };
}

describe('LiveController over deterministic synthetic fixtures', () => {
  it('calibrates, arms, starts and counts three reps with count cues', () => {
    const seq = PRESETS.squatThreeReps();
    const { controller, cuePlayer } = runSequence(seq.samples);
    const state = controller.getState();
    expect(state.calibrated).toBe(true);
    expect(state.setStarted).toBe(true);
    expect(state.detectedReps).toBe(3);
    expect(state.lastRep).not.toBeNull();
    expect(controller.getCollected().reps).toHaveLength(3);
    const countCues = cuePlayer.cues.filter((c) => c.cueId === 'rep_count');
    expect(countCues.map((c) => c.text)).toEqual(['One rep', '2 reps', '3 reps']);
    expect(cuePlayer.cues.some((c) => c.cueId === 'calibration_ready')).toBe(true);
    expect(cuePlayer.cues.some((c) => c.cueId === 'set_started')).toBe(true);
    expect(cuePlayer.cues.some((c) => c.cueId === 'armed')).toBe(true);
  });

  it('never starts a set before it is armed, even if movement is ingested', () => {
    const seq = PRESETS.squatThreeReps();
    const controller = new LiveController({ setId: 'set_unarmed', exercise: 'BACK_SQUAT', side: 'RIGHT', cuePlayer: null });
    controller.startCalibration();
    for (const sample of seq.samples) controller.ingestFrame(toFrame(sample));
    expect(controller.getState().calibrated).toBe(true);
    expect(controller.getState().setStarted).toBe(false);
    expect(controller.getEngineState()).toBe('READY');
    expect(controller.getState().detectedReps).toBe(0);
    // Manual start is rejected before arming.
    expect(controller.startManual()).toBe(false);
  });

  it('ends the set on demand and records the end event', () => {
    const seq = PRESETS.squatThreeReps();
    const { controller, cuePlayer } = runSequence(seq.samples);
    controller.endSet('test end');
    expect(controller.getEngineState()).toBe('REVIEW');
    expect(cuePlayer.cues.some((c) => c.cueId === 'set_ended')).toBe(true);
  });

  it('interrupts a set and records interruption', () => {
    const seq = PRESETS.squatThreeReps();
    const { controller } = runSequence(seq.samples.slice(0, 80));
    controller.interrupt('test interruption');
    expect(controller.getEngineState()).toBe('INTERRUPTED');
    expect(controller.getCollected().interrupted).toBe(true);
  });

  it('proposes ending after inactivity and can continue the set', () => {
    const seq = PRESETS.squatThreeReps();
    const { controller, cuePlayer } = runSequence(seq.samples);
    const last = seq.samples[seq.samples.length - 1]!;
    expect(controller.getState().detectedReps).toBe(3);
    // Hold the standing anchor for >10 s of synthetic stillness.
    for (let i = 1; i <= 250; i += 1) {
      controller.ingestFrame({
        timestampMs: last.sourceTimeMs + i * 66,
        width: last.frameWidth,
        height: last.frameHeight,
        subjectId: 'subject-1',
        landmarks: last.landmarks,
      });
      if (controller.getState().endProposed) break;
    }
    expect(controller.getState().endProposed).toBe(true);
    expect(controller.getEngineState()).toBe('END_PENDING');
    expect(controller.getState().detectedReps).toBe(3);
    controller.dismissEndProposal();
    expect(controller.getState().endProposed).toBe(false);
    expect(controller.getEngineState()).toBe('ACTIVE');
    void cuePlayer;
  });

  it('gives deterministic output for the same input twice', () => {
    const seq = PRESETS.squatThreeReps();
    const a = runSequence(seq.samples);
    const b = runSequence(seq.samples);
    expect(a.controller.getState().detectedReps).toBe(b.controller.getState().detectedReps);
    expect(a.cuePlayer.cues.map((c) => c.text)).toEqual(b.cuePlayer.cues.map((c) => c.text));
  });

  it('fixture pose provider is explicit, labeled and never claims to be real', async () => {
    const provider = createFixturePoseProvider();
    expect(provider.kind).toBe('fixture');
    expect(provider.label.toLowerCase()).toContain('fixture');
    const result = await provider.analyzeVideo({
      path: 'synthetic',
      exercise: 'BACK_SQUAT',
      side: 'RIGHT',
      trimStartMs: 0,
      trimEndMs: 60000,
      sampleHz: 15,
    });
    expect(result.samples.length).toBeGreaterThan(0);
    expect(result.samples.every((s) => s.source === 'FILE')).toBe(true);
    expect(result.samples.every((s) => s.modelVersion.length > 0)).toBe(true);
  });
});
