import type { StyleProp, ViewStyle } from 'react-native';
import type { Landmark } from '@asc/contracts';

/**
 * Types shared by the JS bridge and the native PoseCamera module.
 *
 * Raw image buffers never cross the bridge: only compact landmark frames and
 * file-level analysis results.
 */

export type NativePoseFrame = {
  /** Capture timestamp in nanoseconds (monotonic, CLOCK_MONOTONIC / mach_absolute_time). */
  timestampNs: number;
  /** Upright canonical frame dimensions after rotation transform. */
  width: number;
  height: number;
  /** Degrees the decoder rotated the raw frame to present an upright image. */
  rotationDeg: number;
  subjectId: string | null;
  landmarks: Landmark[];
};

export type NativeCameraStatus = {
  permission: 'granted' | 'denied' | 'undetermined';
  running: boolean;
  modelReady: boolean;
  message?: string;
  recording?: boolean;
};

export type NativeRecordingResult = {
  path: string;
  durationMs: number;
};

export type NativeAnalyzeOptions = {
  trimStartMs: number;
  trimEndMs: number;
  sampleHz: number;
};

export type NativeAnalyzeProgress = {
  progress: number;
  sampledFrames: number;
};

export type NativeAnalyzeResult = {
  frames: NativePoseFrame[];
  durationMs: number;
  width: number;
  height: number;
  rotationDeg: number;
  warnings: string[];
  cancelled: boolean;
};

export type NativePoseCameraModule = {
  isAvailable(): boolean;
  requestCameraPermission(): Promise<{ status?: string; granted?: boolean }>;
  setModelPath(path: string): void;
  analyzeVideoAsync(path: string, options: NativeAnalyzeOptions): Promise<NativeAnalyzeResult>;
  cancelVideoAnalysis(): void;
  addListener?: (eventName: 'onAnalysisProgress', listener: (event: NativeAnalyzeProgress) => void) => { remove(): void };
};

export type NativePoseCameraViewProps = {
  /** Absolute path of the bundled pose_landmarker_lite.task asset. */
  modelPath: string;
  active: boolean;
  /** 'LEFT' | 'RIGHT' | 'FRONT' — back camera by default, no digital zoom. */
  side: 'LEFT' | 'RIGHT';
  exercise: string;
  showSkeleton: boolean;
  style?: StyleProp<ViewStyle>;
  onPose?: (event: { nativeEvent: NativePoseFrame }) => void;
  onStatus?: (event: { nativeEvent: NativeCameraStatus }) => void;
  onError?: (event: { nativeEvent: { message: string } }) => void;
};
