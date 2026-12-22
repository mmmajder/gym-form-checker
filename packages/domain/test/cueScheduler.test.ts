import { describe, expect, it } from 'vitest';
import { CueScheduler, DEFAULT_CUE_SCHEDULER_CONFIG } from '../src/audio/cueScheduler';

const text = {
  count: (n: number) => ({ cueId: `count_${n}`, text: `Rep ${n}`, priority: 'COUNT' as const }),
  form: (id: string, token: string) => ({ cueId: `form_${id}`, text: id, priority: 'COACHING' as const, phaseToken: token }),
  track: (id: string) => ({ cueId: `track_${id}`, text: id, priority: 'TRACKING' as const }),
  stop: () => ({ cueId: 'mute', text: 'Muted', priority: 'STOP_MUTE' as const }),
  rest: (id: string, token: string) => ({ cueId: `rest_${id}`, text: id, priority: 'REST' as const, phaseToken: token }),
};

describe('CueScheduler', () => {
  it('plays one cue at a time and respects priority ordering', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.count(1), eligibleAtMs: 100 }, 100);
    s.enqueue({ ...text.track('lost'), eligibleAtMs: 100 }, 100);
    const first = s.tick(100);
    expect(first.start?.cueId).toBe('track_lost');
    expect(first.start?.durationMs).toBe(2000);
    expect(s.isSpeaking).toBe(true);
    // Still speaking: nothing else starts even when another cue arrives.
    s.enqueue({ ...text.count(2), eligibleAtMs: 1500 }, 1500);
    expect(s.tick(1500).start).toBeNull();
    // Finished at 2100: the queued cue starts, if still fresh.
    const next = s.tick(2100);
    expect(next.start?.cueId).toBe('count_2');
  });

  it('chooses the highest-priority cue among multiple queued', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.rest('breathe', 'rest-1'), eligibleAtMs: 0 }, 0);
    s.enqueue({ ...text.form('brace', 'rep-1'), eligibleAtMs: 0 }, 0);
    s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 0);
    // Priority order: count/milestone > coaching > rest response.
    expect(s.tick(0).start?.cueId).toBe('count_1');
  });

  it('clamps spoken duration to 2 seconds max', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.count(1), durationMs: 5000, eligibleAtMs: 0 }, 0);
    const r = s.tick(0);
    expect(r.start?.durationMs).toBe(2000);
  });

  it('drops stale cues older than 1.5 s in the queue', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 0);
    expect(s.tick(1600).start).toBeNull();
    expect(s.snapshot(1600).queued).toBe(0);
  });

  it('drops cues that are not yet eligible until eligible, then expire on age', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.count(1), eligibleAtMs: 500 }, 0);
    expect(s.tick(400).start).toBeNull();
    expect(s.tick(500).start?.cueId).toBe('count_1');
  });

  it('suppresses duplicate cues for 20 s, then allows again', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 0);
    expect(s.tick(0).start?.cueId).toBe('count_1');
    expect(s.tick(2000).start).toBeNull();
    expect(s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 3000)).toBe(false);
    expect(s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 20_001)).toBe(true);
    expect(s.tick(20_001).start?.cueId).toBe('count_1');
  });

  it('allows tracking-state cues to repeat and to bypass duplicate suppression', () => {
    const s = new CueScheduler();
    expect(s.enqueue({ ...text.track('lost'), eligibleAtMs: 0 }, 0)).toBe(true);
    expect(s.tick(0).start?.cueId).toBe('track_lost');
    expect(s.enqueue({ ...text.track('lost'), eligibleAtMs: 0 }, 2500)).toBe(true);
    expect(s.tick(2500).start?.cueId).toBe('track_lost');
  });

  it('enforces at most one form cue per rep phase', () => {
    const s = new CueScheduler();
    expect(s.enqueue({ ...text.form('brace', 'rep-1'), eligibleAtMs: 0 }, 0)).toBe(true);
    expect(s.tick(0).start?.cueId).toBe('form_brace');
    expect(s.enqueue({ ...text.form('depth', 'rep-1'), eligibleAtMs: 0 }, 9000)).toBe(false);
    expect(s.enqueue({ ...text.form('depth', 'rep-2'), eligibleAtMs: 0 }, 9000)).toBe(true);
  });

  it('enforces the 8 s form cue cooldown, measured from playback start', () => {
    const s = new CueScheduler();
    expect(s.enqueue({ ...text.form('brace', 'rep-1'), eligibleAtMs: 0 }, 0)).toBe(true);
    s.tick(0);
    expect(s.enqueue({ ...text.form('depth', 'rep-2'), eligibleAtMs: 0 }, 7999)).toBe(false);
    expect(s.enqueue({ ...text.form('depth', 'rep-2'), eligibleAtMs: 0 }, 8000)).toBe(true);
    expect(s.tick(8000).start?.cueId).toBe('form_depth');
  });

  it('muting stops current speech, clears the queue and rejects new cues', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.track('lost'), eligibleAtMs: 0 }, 0);
    s.tick(0);
    s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 100);
    s.mute();
    expect(s.muted).toBe(true);
    expect(s.enqueue({ ...text.count(2), eligibleAtMs: 0 }, 200)).toBe(false);
    expect(s.snapshot(300)).toEqual({ queued: 0, speaking: false, muted: true });
    const t = s.tick(300);
    expect(t.start).toBeNull();
    expect(t.stopCurrent).toBe(false);
    s.unmute();
    expect(s.enqueue({ ...text.stop(), eligibleAtMs: 0 }, 5000)).toBe(true);
  });

  it('stopAll clears speech and queue but preserves mute state', () => {
    const s = new CueScheduler();
    s.mute();
    s.unmute();
    s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 0);
    s.tick(0);
    s.stopAll(10);
    expect(s.isSpeaking).toBe(false);
    expect(s.snapshot(10)).toEqual({ queued: 0, speaking: false, muted: false });
  });

  it('drops form and count cues when tracking is lost, keeps tracking cues', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.track('lost'), eligibleAtMs: 0 }, 0);
    s.tick(0);
    // While track_lost plays, queue others; then tracking lost event.
    s.tick(2000); // nothing queued
    const s2 = new CueScheduler();
    s2.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 0);
    s2.enqueue({ ...text.form('brace', 'rep-1'), eligibleAtMs: 0 }, 0);
    s2.enqueue({ ...text.track('lost'), eligibleAtMs: 0 }, 0);
    s2.onTrackingLost();
    // Only the TRACKING cue remains.
    expect(s2.tick(0).start?.cueId).toBe('track_lost');
    expect(s2.snapshot(0).queued).toBe(0);
  });

  it('drops queued cues from older phases on phase change', () => {
    const s = new CueScheduler();
    s.onPhaseChanged('rep-1');
    expect(s.enqueue({ ...text.rest('breathe', 'rep-1'), eligibleAtMs: 0 }, 0)).toBe(true);
    expect(s.enqueue({ ...text.track('lost'), eligibleAtMs: 0 }, 0)).toBe(true);
    s.onPhaseChanged('rep-2');
    expect(s.tick(0).start?.cueId).toBe('track_lost');
    expect(s.snapshot(0).queued).toBe(0);
  });

  it('half-duplex: beforeListen stops playback and clears the queue', () => {
    const s = new CueScheduler();
    s.enqueue({ ...text.count(1), eligibleAtMs: 0 }, 0);
    s.tick(0);
    s.enqueue({ ...text.count(2), eligibleAtMs: 0 }, 500);
    s.beforeListen(600);
    expect(s.isSpeaking).toBe(false);
    expect(s.snapshot(600).queued).toBe(0);
  });

  it('uses the documented default configuration', () => {
    expect(DEFAULT_CUE_SCHEDULER_CONFIG).toEqual({
      maxDurationMs: 2000,
      formCueCooldownMs: 8000,
      duplicateSuppressionMs: 20_000,
      maxQueueAgeMs: 1500,
    });
  });
});
