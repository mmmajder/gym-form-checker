/**
 * Single serialized cue playback queue (pure scheduling logic; actual audio
 * playback lives in the mobile app behind CuePlayer).
 *
 * Priorities: explicit stop/mute > tracking state change > count/milestone >
 * coaching > rest response. Cues are spoken one at a time, last at most ~2 s,
 * are dropped when stale (>1.5 s) or when their rep/set phase is no longer
 * relevant, and identical cues are suppressed for 20 s.
 */
export type CuePriority = 'STOP_MUTE' | 'TRACKING' | 'COUNT' | 'COACHING' | 'REST';

const PRIORITY_RANK: Record<CuePriority, number> = {
  STOP_MUTE: 5,
  TRACKING: 4,
  COUNT: 3,
  COACHING: 2,
  REST: 1,
};

export type CueRequest = {
  /** Stable cue id (e.g. bundled audio id or 'rep_count_3'). */
  cueId: string;
  text: string;
  priority: CuePriority;
  /** When the cue became eligible. */
  eligibleAtMs: number;
  /** Estimated spoken duration; clamped to the 2 s maximum. */
  durationMs?: number;
  /** Identifies the rep/phase the cue belongs to; stale phases are dropped. */
  phaseToken?: string;
  assetId?: string | null;
};

export type CueSchedulerConfig = {
  maxDurationMs: number;
  formCueCooldownMs: number;
  duplicateSuppressionMs: number;
  maxQueueAgeMs: number;
};

export const DEFAULT_CUE_SCHEDULER_CONFIG: CueSchedulerConfig = {
  maxDurationMs: 2000,
  formCueCooldownMs: 8000,
  duplicateSuppressionMs: 20_000,
  maxQueueAgeMs: 1500,
};

type QueueEntry = {
  request: CueRequest;
  enqueuedAtMs: number;
};

export type PlaybackInstruction = {
  cueId: string;
  text: string;
  assetId: string | null;
  durationMs: number;
  startedAtMs: number;
  phaseToken?: string;
};

export class CueScheduler {
  private queue: QueueEntry[] = [];
  private mutedValue = false;
  private current: { instruction: PlaybackInstruction; endsAtMs: number } | null = null;
  private lastSpokenByCue = new Map<string, number>();
  private lastFormCueAt: number | null = null;
  private lastFormCueRep: string | null = null;
  private currentPhaseToken: string | null = null;

  constructor(private readonly config: CueSchedulerConfig = DEFAULT_CUE_SCHEDULER_CONFIG) {}

  get muted(): boolean {
    return this.mutedValue;
  }

  get isSpeaking(): boolean {
    return this.current !== null;
  }

  enqueue(request: CueRequest, nowMs: number): boolean {
    if (this.mutedValue) return false;
    if (request.priority === 'COACHING') {
      // At most one form cue per rep.
      if (request.phaseToken && request.phaseToken === this.lastFormCueRep) return false;
      // At most one form cue every 8 s, including the currently playing one.
      if (this.lastFormCueAt !== null && nowMs - this.lastFormCueAt < this.config.formCueCooldownMs) {
        return false;
      }
    }
    if (request.priority !== 'TRACKING' && request.priority !== 'STOP_MUTE') {
      const last = this.lastSpokenByCue.get(request.cueId);
      if (last !== undefined && nowMs - last < this.config.duplicateSuppressionMs) {
        return false;
      }
    }
    if (request.phaseToken && this.currentPhaseToken && request.phaseToken !== this.currentPhaseToken) {
      return false;
    }
    this.queue.push({ request, enqueuedAtMs: nowMs });
    return true;
  }

  /**
   * Advances the queue at `nowMs`. Returns the cue to start speaking (if any)
   * and whether a currently speaking cue must be stopped (mute/stop or duck).
   */
  tick(nowMs: number): { start: PlaybackInstruction | null; stopCurrent: boolean } {
    let stopCurrent = false;
    if (this.current && nowMs >= this.current.endsAtMs) {
      this.current = null;
    }
    if (this.mutedValue) {
      if (this.current) {
        this.current = null;
        this.queue = [];
        stopCurrent = true;
      } else {
        this.queue = [];
      }
      return { start: null, stopCurrent };
    }
    // Drop expired entries. A cue is fresh for 1.5 s after it is enqueued;
    // cues scheduled for a future eligibility time are kept until then.
    this.queue = this.queue.filter(
      ({ request, enqueuedAtMs }) =>
        request.eligibleAtMs > nowMs || nowMs - enqueuedAtMs <= this.config.maxQueueAgeMs,
    );
    if (this.current) return { start: null, stopCurrent };

    if (this.queue.length === 0) return { start: null, stopCurrent };

    this.queue.sort((a, b) => {
      const rank = PRIORITY_RANK[b.request.priority] - PRIORITY_RANK[a.request.priority];
      if (rank !== 0) return rank;
      return a.request.eligibleAtMs - b.request.eligibleAtMs;
    });
    const readyIndex = this.queue.findIndex((e) => e.request.eligibleAtMs <= nowMs);
    if (readyIndex === -1) return { start: null, stopCurrent };
    const next = this.queue.splice(readyIndex, 1)[0];
    if (!next) return { start: null, stopCurrent };
    // A higher priority cue that arrived while another waits can preempt only if not yet speaking.
    const duration = Math.max(0, Math.min(next.request.durationMs ?? this.config.maxDurationMs, this.config.maxDurationMs));
    const instruction: PlaybackInstruction = {
      cueId: next.request.cueId,
      text: next.request.text,
      assetId: next.request.assetId ?? null,
      durationMs: duration,
      startedAtMs: nowMs,
      ...(next.request.phaseToken ? { phaseToken: next.request.phaseToken } : {}),
    };
    this.current = { instruction, endsAtMs: nowMs + duration };
    this.lastSpokenByCue.set(next.request.cueId, nowMs);
    if (next.request.priority === 'COACHING') {
      this.lastFormCueAt = nowMs;
      this.lastFormCueRep = next.request.phaseToken ?? null;
    }
    return { start: instruction, stopCurrent };
  }

  /** Immediately stops speech and clears pending cues (keeps mute state). */
  stopAll(nowMs: number): void {
    void nowMs;
    this.queue = [];
    this.current = null;
  }

  /** Mutes the coach; clears queue and stops current speech. Workout state is untouched. */
  mute(): void {
    this.mutedValue = true;
    this.queue = [];
    this.current = null;
  }

  unmute(): void {
    this.mutedValue = false;
  }

  /** Called when tracking becomes LOST; drops form/count cues to avoid stale speech. */
  onTrackingLost(): void {
    this.queue = this.queue.filter((e) => e.request.priority === 'TRACKING' || e.request.priority === 'STOP_MUTE');
  }

  /** Called on rep/phase transitions; queued cues for older phases become stale. */
  onPhaseChanged(newPhaseToken: string): void {
    this.currentPhaseToken = newPhaseToken;
    this.queue = this.queue.filter(
      (e) =>
        e.request.priority === 'TRACKING' ||
        e.request.priority === 'STOP_MUTE' ||
        !e.request.phaseToken ||
        e.request.phaseToken === newPhaseToken,
    );
  }

  /** Half-duplex: speech input begins, so stop/duck playback before listening. */
  beforeListen(nowMs: number): void {
    this.stopAll(nowMs);
  }

  snapshot(nowMs: number): { queued: number; speaking: boolean; muted: boolean } {
    return {
      queued: this.queue.length,
      speaking: this.current !== null && nowMs < this.current.endsAtMs,
      muted: this.mutedValue,
    };
  }
}
