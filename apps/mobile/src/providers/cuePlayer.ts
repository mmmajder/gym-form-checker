import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { CueScheduler, DEFAULT_CUE_SCHEDULER_CONFIG } from '@asc/domain';
import type { CuePlayer } from './types';

const ESTIMATE_BASE_MS = 450;
const ESTIMATE_PER_CHAR_MS = 55;

export function estimateCueDurationMs(text: string, maxDurationMs = 2000): number {
  return Math.max(ESTIMATE_BASE_MS, Math.min(maxDurationMs, ESTIMATE_BASE_MS + text.length * ESTIMATE_PER_CHAR_MS));
}

/**
 * Device cue player: the pure CueScheduler decides what may be spoken and
 * when; this class serializes actual playback through the OS voice. It keeps
 * one utterance at a time, mutes by stopping speech immediately, and never
 * echoes microphone input because speech input is push-to-talk while playback
 * is stopped.
 */
export class DeviceCuePlayer implements CuePlayer {
  private readonly scheduler = new CueScheduler({
    maxDurationMs: DEFAULT_CUE_SCHEDULER_CONFIG.maxDurationMs,
    formCueCooldownMs: DEFAULT_CUE_SCHEDULER_CONFIG.formCueCooldownMs,
    duplicateSuppressionMs: DEFAULT_CUE_SCHEDULER_CONFIG.duplicateSuppressionMs,
    maxQueueAgeMs: DEFAULT_CUE_SCHEDULER_CONFIG.maxQueueAgeMs,
  });
  private readonly listeners = new Set<(cue: { cueId: string; text: string }) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private speakingCueId: string | null = null;
  private hapticsEnabled = true;

  constructor() {
    this.timer = setInterval(() => this.tick(), 100);
  }

  get muted(): boolean {
    return this.scheduler.muted;
  }

  private now(): number {
    return Date.now();
  }

  private tick(): void {
    const now = this.now();
    const { start, stopCurrent } = this.scheduler.tick(now);
    if (stopCurrent) {
      void Speech.stop();
      this.speakingCueId = null;
    }
    if (!start) return;
    this.speakingCueId = start.cueId;
    for (const listener of this.listeners) listener({ cueId: start.cueId, text: start.text });
    try {
      Speech.stop();
      Speech.speak(start.text, {
        language: 'en-US',
        rate: 1.05,
        pitch: 1.0,
        onDone: () => {
          if (this.speakingCueId === start.cueId) this.speakingCueId = null;
        },
        onStopped: () => {
          if (this.speakingCueId === start.cueId) this.speakingCueId = null;
        },
      });
      if (this.hapticsEnabled) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      }
    } catch {
      /* Speech failures must never break the workout flow. */
    }
  }

  enqueueText(
    priority: 'STOP_MUTE' | 'TRACKING' | 'COUNT' | 'COACHING' | 'REST',
    cueId: string,
    text: string,
    phaseToken?: string,
  ): void {
    if (this.scheduler.muted) return;
    const now = this.now();
    this.scheduler.enqueue(
      {
        cueId,
        text,
        priority,
        eligibleAtMs: now,
        durationMs: estimateCueDurationMs(text),
        ...(phaseToken ? { phaseToken } : {}),
      },
      now,
    );
  }

  setMuted(muted: boolean): void {
    if (muted) {
      this.scheduler.mute();
      void Speech.stop();
      this.speakingCueId = null;
    } else {
      this.scheduler.unmute();
    }
  }

  stopAll(): void {
    this.scheduler.stopAll(this.now());
    void Speech.stop();
    this.speakingCueId = null;
  }

  onPhaseChanged(phaseToken: string): void {
    this.scheduler.onPhaseChanged(phaseToken);
  }

  onTrackingLost(): void {
    this.scheduler.onTrackingLost();
  }

  onCueStarted(listener: (cue: { cueId: string; text: string }) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }

  snapshot(): { queued: number; speaking: boolean; muted: boolean } {
    return this.scheduler.snapshot(this.now());
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
    this.stopAll();
  }
}

let sharedPlayer: DeviceCuePlayer | null = null;

export function getSharedCuePlayer(): DeviceCuePlayer {
  if (!sharedPlayer) sharedPlayer = new DeviceCuePlayer();
  return sharedPlayer;
}
