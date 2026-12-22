import {
  MODEL_VERSION,
  type Calibration,
  type Exercise,
  type Observation,
  type PoseSample,
  type QualityState,
  type RepEvent,
  type SessionState,
  type Side,
} from '@asc/contracts';
import { MotionEngine } from '@asc/domain';
import type { EngineEvent, EngineSnapshot } from '@asc/domain';
import { collectEngineEvents, type CollectResult } from '@/services/session';
import type { CuePlayer, RawPoseFrame } from '@/providers/types';

export type LiveState = {
  engineState: SessionState;
  phase: string;
  detectedReps: number;
  partialReps: number;
  quality: QualityState;
  qualityReasons: string[];
  endProposed: boolean;
  calibrationProgress: number;
  calibrationReasons: string[];
  calibrated: boolean;
  setStarted: boolean;
  lastRep: RepEvent | null;
  lastPartial: RepEvent | null;
  observationCodes: string[];
  lastObservation: Observation | null;
  setStartMs: number | null;
  sampleCount: number;
  notice: string | null;
};

export type LiveControllerOptions = {
  setId: string;
  exercise: Exercise;
  side: Side;
  cuePlayer?: CuePlayer | null;
  onChange?: (state: LiveState) => void;
  onCalibration?: (calibration: Calibration) => void;
  voiceEnabled?: boolean;
};

function firstSentence(text: string): string {
  const sentence = text.split(/(?<=[.!?])\s/)[0] ?? text;
  return sentence.length <= 110 ? sentence : `${sentence.slice(0, 107)}...`;
}

/**
 * Imperative controller around the deterministic MotionEngine for a LIVE
 * session. It converts compact camera frames into pose samples, feeds the
 * engine, and maps idempotent engine events to count/coaching cues through the
 * CueScheduler. No React state lives here so it is testable with fake clocks.
 */
export class LiveController {
  private readonly engine: MotionEngine;
  private readonly cuePlayer: CuePlayer | null;
  private readonly onChange?: (state: LiveState) => void;
  private readonly onCalibration?: (calibration: Calibration) => void;
  private readonly collected: CollectResult = {
    reps: [],
    partials: [],
    observations: [],
    detectedReps: 0,
    interrupted: false,
    endProposed: false,
    setStarted: false,
  };
  private sampleId = 0;
  private lastFrameMs: number | null = null;
  private sampleCount = 0;
  private state: LiveState;
  private lastQuality: QualityState = 'GOOD';
  private phaseToken = 'setup';
  private lastLimitedCueAt = 0;

  constructor(private readonly opts: LiveControllerOptions) {
    this.engine = new MotionEngine({
      setId: opts.setId,
      exercise: opts.exercise,
      side: opts.side,
      modelVersion: MODEL_VERSION,
      proposeAutoEnd: true,
    });
    this.cuePlayer = opts.cuePlayer ?? null;
    this.onChange = opts.onChange;
    this.onCalibration = opts.onCalibration;
    this.state = {
      engineState: 'IDLE',
      phase: 'ANCHOR',
      detectedReps: 0,
      partialReps: 0,
      quality: 'GOOD',
      qualityReasons: [],
      endProposed: false,
      calibrationProgress: 0,
      calibrationReasons: [],
      calibrated: false,
      setStarted: false,
      lastRep: null,
      lastPartial: null,
      observationCodes: [],
      lastObservation: null,
      setStartMs: null,
      sampleCount: 0,
      notice: null,
    };
  }

  getState(): LiveState {
    return this.state;
  }

  getCollected(): CollectResult {
    return this.collected;
  }

  getEngineState(): SessionState {
    return this.engine.state;
  }

  private emit(patch: Partial<LiveState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange?.(this.state);
  }

  private refreshFromEngine(events: readonly EngineEvent[] = []): void {
    const snap: EngineSnapshot = this.engine.snapshot();
    const patch: Partial<LiveState> = {
      engineState: snap.state,
      phase: snap.phase,
      detectedReps: snap.detectedReps,
      partialReps: snap.partialReps,
      quality: snap.quality.state,
      qualityReasons: snap.quality.reasons,
      endProposed: snap.endProposed,
      calibrated: snap.calibration !== null,
      setStarted: this.collected.setStarted,
      lastRep: snap.lastRep,
      lastPartial: snap.lastPartial,
      observationCodes: this.collected.observations.map((o) => o.code),
      setStartMs: snap.setStartMs,
      sampleCount: this.sampleCount,
    };
    if (events.length > 0) this.emit(patch);
    else this.emit(patch);
  }

  private cue(priority: 'STOP_MUTE' | 'TRACKING' | 'COUNT' | 'COACHING' | 'REST', cueId: string, text: string, token?: string): void {
    this.cuePlayer?.enqueueText(priority, cueId, text, token);
  }

  private handleEvents(events: EngineEvent[]): void {
    if (events.length === 0) return;
    collectEngineEvents(events, this.collected);
    let notice: string | null = null;
    for (const event of events) {
      switch (event.type) {
        case 'CALIBRATION_PROGRESS':
          this.emit({
            calibrationProgress: event.progress,
            calibrationReasons: event.reasons,
          });
          break;
        case 'CALIBRATED':
          this.onCalibration?.(event.calibration);
          this.cuePlayer?.onPhaseChanged('ready');
          this.phaseToken = 'ready';
          this.cue('TRACKING', 'calibration_ready', 'Calibration ready. Arm the set when you are ready.');
          this.emit({ calibrated: true, calibrationProgress: 1, calibrationReasons: [] });
          break;
        case 'CALIBRATION_FAILED':
          this.emit({ calibrationProgress: 0, calibrationReasons: event.reasons, calibrated: false });
          break;
        case 'SET_STARTED':
          this.phaseToken = 'active';
          this.cuePlayer?.onPhaseChanged(this.phaseToken);
          this.cue('TRACKING', 'set_started', 'Set started.', this.phaseToken);
          break;
        case 'REP_COMPLETED': {
          const token = `rep:${event.rep.id}`;
          this.phaseToken = token;
          this.cuePlayer?.onPhaseChanged(token);
          const count = this.collected.reps.length;
          this.cue('COUNT', 'rep_count', count === 1 ? 'One rep' : `${count} reps`, token);
          break;
        }
        case 'REP_PARTIAL':
          notice = `Partial rep recorded: ${event.reason}. Confirm the true rep count in review.`;
          this.cuePlayer?.onPhaseChanged(`partial:${event.rep.id}`);
          break;
        case 'OBSERVATION_CREATED': {
          if (event.observation.allowedLiveCueId) {
            const token = `rep:${event.observation.repId ?? 'current'}`;
            this.cuePlayer?.onPhaseChanged(token);
            this.cue('COACHING', event.observation.allowedLiveCueId, firstSentence(event.observation.explanation), token);
          }
          break;
        }
        case 'TRACKING_CHANGED': {
          const q = event.quality.state;
          if (q === 'LOST' && this.lastQuality !== 'LOST') {
            this.cuePlayer?.onTrackingLost();
            notice = 'Tracking lost. Cues muted until the pose is reacquired; no reps are counted through the gap.';
          } else if (q === 'LIMITED' && this.lastQuality === 'GOOD') {
            this.cuePlayer?.onTrackingLost();
            notice = 'Tracking limited. Form cues are muted while landmarks are unreliable.';
            const now = Date.now();
            if (now - this.lastLimitedCueAt > 8000) {
              this.lastLimitedCueAt = now;
              this.cue('TRACKING', 'tracking_limited', 'Tracking limited. Stand still and keep your full side view in frame.');
            }
          } else if (q === 'GOOD' && this.lastQuality !== 'GOOD') {
            notice = '';
          }
          this.lastQuality = q;
          break;
        }
        case 'SET_END_PROPOSED':
          notice = event.reason ? `End of set suggested: ${event.reason}` : 'End of set suggested.';
          break;
        case 'SET_ENDED':
          this.phaseToken = 'review';
          this.cuePlayer?.onPhaseChanged(this.phaseToken);
          this.cue('TRACKING', 'set_ended', 'Set ended. Review the set.', this.phaseToken);
          break;
        case 'INTERRUPTED':
          notice = `Set interrupted: ${event.reason}`;
          break;
        default:
          break;
      }
    }
    this.refreshFromEngine(events);
    if (notice !== null) this.emit({ notice: notice === '' ? null : notice });
  }

  startCalibration(): void {
    this.sampleId = 0;
    this.sampleCount = 0;
    this.lastFrameMs = null;
    this.lastQuality = 'GOOD';
    this.collected.reps = [];
    this.collected.partials = [];
    this.collected.observations = [];
    this.collected.detectedReps = 0;
    this.collected.interrupted = false;
    this.collected.setStarted = false;
    this.collected.endProposed = false;
    this.engine.startCalibration(0);
    this.cuePlayer?.onPhaseChanged('calibrating');
    this.emit({
      engineState: this.engine.state,
      phase: 'ANCHOR',
      detectedReps: 0,
      partialReps: 0,
      endProposed: false,
      calibrationProgress: 0,
      calibrationReasons: [],
      calibrated: false,
      setStarted: false,
      lastRep: null,
      lastPartial: null,
      observationCodes: [],
      lastObservation: null,
      setStartMs: null,
      sampleCount: 0,
      notice: null,
    });
  }

  arm(): boolean {
    const result = this.engine.arm();
    if (!result.ok) {
      this.emit({ notice: result.reason ?? 'Calibrate before arming.' });
      return false;
    }
    this.cuePlayer?.onPhaseChanged('armed');
    this.cue('TRACKING', 'armed', 'Armed. Start with the button or begin your first rep.', 'armed');
    this.refreshFromEngine();
    return true;
  }

  disarm(): void {
    this.engine.disarm();
    this.refreshFromEngine();
  }

  startManual(): boolean {
    const events = this.engine.startManual(this.lastFrameMs ?? 0);
    this.handleEvents(events);
    if (events.length === 0) {
      this.emit({ notice: 'Arm the set first, then start it.' });
      return false;
    }
    return true;
  }

  dismissEndProposal(): void {
    const at = this.lastFrameMs ?? 0;
    const ok = this.engine.dismissEndProposal(at);
    this.emit({ endProposed: false, notice: ok ? 'Continuing the set.' : null });
    this.refreshFromEngine();
  }

  endSet(reason = 'set ended by user'): void {
    const at = this.lastFrameMs ?? 0;
    const events = this.engine.endSet(at, reason);
    this.handleEvents(events);
  }

  interrupt(reason: string): void {
    const at = this.lastFrameMs ?? 0;
    const events = this.engine.interrupt(at, reason);
    this.handleEvents(events);
  }

  cancel(): void {
    this.engine.cancel();
    this.refreshFromEngine();
  }

  ingestFrame(frame: RawPoseFrame): void {
    this.sampleId += 1;
    this.sampleCount += 1;
    const ts = frame.timestampMs;
    this.lastFrameMs = ts;
    const sample: PoseSample = {
      sampleId: this.sampleId,
      sourceTimeMs: ts,
      source: 'LIVE',
      receivedAtMonotonicMs: ts,
      frameWidth: Math.max(1, Math.round(frame.width)),
      frameHeight: Math.max(1, Math.round(frame.height)),
      subjectId: frame.subjectId ?? null,
      landmarks: frame.landmarks,
      modelVersion: MODEL_VERSION,
      ...(frame.rotationDeg !== undefined ? { rotationDeg: frame.rotationDeg } : {}),
    };
    try {
      const events = this.engine.ingest(sample);
      if (events.length > 0) this.handleEvents(events);
      else if (this.sampleCount % 10 === 0) this.refreshFromEngine();
    } catch (error) {
      this.emit({ notice: error instanceof Error ? error.message : 'Pose processing failed on this frame.' });
    }
  }
}
