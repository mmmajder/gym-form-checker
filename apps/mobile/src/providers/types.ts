import type React from 'react';
import type { RefAttributes, ForwardRefExoticComponent } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type {
  Calibration,
  CoachRequest,
  CoachResponse,
  Exercise,
  Landmark,
  PoseSample,
  Side,
  SyncBatchRequest,
  SyncBatchResponse,
} from '@asc/contracts';

/** Injectable clock so engine/session logic stays deterministic under test. */
export type Clock = {
  nowMs(): number;
  nowIso(): string;
};

export const systemClock: Clock = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

/** Compact frame as emitted by the native/bridge layer (no pixels). */
export type RawPoseFrame = {
  /** Monotonic capture timestamp (LIVE) or presentation timestamp relative to trim start (FILE). */
  timestampMs: number;
  width: number;
  height: number;
  rotationDeg?: number;
  subjectId?: string | null;
  landmarks: Landmark[];
};

export type CameraStatus = {
  permission: 'granted' | 'denied' | 'undetermined';
  running: boolean;
  modelReady: boolean;
  message?: string;
  recording?: boolean;
};

export type RecordedVideo = {
  path: string;
  durationMs: number;
};

export type CameraViewProps = {
  exercise: Exercise;
  side: Side;
  /** True when the view should capture frames and emit pose samples. */
  active: boolean;
  showSkeleton?: boolean;
  style?: StyleProp<ViewStyle>;
  onRawFrame?: (frame: RawPoseFrame) => void;
  onStatus?: (status: CameraStatus) => void;
  onError?: (message: string) => void;
};

export type PoseCameraHandle = {
  startRecording(path: string): Promise<void>;
  stopRecording(): Promise<RecordedVideo | null>;
};

export type CameraViewComponent = ForwardRefExoticComponent<
  CameraViewProps & RefAttributes<PoseCameraHandle>
>;

export type VideoAnalysisInput = {
  path: string;
  exercise: Exercise;
  side: Side;
  /** Trim window in milliseconds of the source presentation time. */
  trimStartMs: number;
  trimEndMs: number;
  sampleHz?: number;
};

export type VideoAnalysisProgress = {
  /** 0..1 over the trim window. */
  progress: number;
  sampledFrames: number;
};

export type VideoAnalysisResult = {
  samples: PoseSample[];
  durationMs: number;
  frameWidth: number;
  frameHeight: number;
  rotationDeg: number;
  /** Non-fatal notes (e.g. dropped frames, no pose found). */
  warnings: string[];
  cancelled: boolean;
};

export type AnalysisCanceller = { cancelled: boolean };

/**
 * PoseProvider seam: production uses the real native MediaPipe module; the
 * fixture provider is only selectable in development builds with an explicit
 * developer flag (POSE_PROVIDER=fixture).
 */
export type PoseProvider = {
  kind: 'real' | 'fixture';
  label: string;
  CameraView: CameraViewComponent | React.ComponentType<CameraViewProps>;
  requestCameraPermission(): Promise<'granted' | 'denied' | 'unavailable'>;
  analyzeVideo(
    input: VideoAnalysisInput,
    options?: { onProgress?: (p: VideoAnalysisProgress) => void; cancel?: AnalysisCanceller },
  ): Promise<VideoAnalysisResult>;
};

/** Speech output (TTS) seam. */
export type SpeechOutput = {
  kind: 'device' | 'unavailable';
  speak(text: string): Promise<void>;
  stop(): Promise<void>;
  isSpeaking(): Promise<boolean>;
};

export type SpeechInputStatus = {
  available: boolean;
  mode: 'external' | 'none';
  reason?: string;
};

/** Speech input (STT) seam: only optional external STT can be available in this prototype. */
export type SpeechInput = {
  status(): Promise<SpeechInputStatus>;
  start(): Promise<void>;
  stopAndTranscribe(): Promise<{ text: string; source: 'external' }>;
  cancel(): Promise<void>;
};

/** CuePlayer seam: single serialized playback queue. */
export type CuePlayer = {
  enqueueText(priority: 'STOP_MUTE' | 'TRACKING' | 'COUNT' | 'COACHING' | 'REST', cueId: string, text: string, phaseToken?: string): void;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  stopAll(): void;
  onPhaseChanged(phaseToken: string): void;
  onTrackingLost(): void;
  onCueStarted(listener: (cue: { cueId: string; text: string }) => void): () => void;
  dispose(): void;
  snapshot(): { queued: number; speaking: boolean; muted: boolean };
};

export type CoachProvider = {
  kind: 'local' | 'llm';
  ask(request: CoachRequest): Promise<CoachResponse>;
};

export type SyncProvider = {
  push(batch: SyncBatchRequest): Promise<SyncBatchResponse>;
  changes(cursor: string): Promise<{ changes: unknown[]; cursor: string; hasMore: boolean }>;
};

export type WorkoutRepository = {
  init(): Promise<void>;
};
