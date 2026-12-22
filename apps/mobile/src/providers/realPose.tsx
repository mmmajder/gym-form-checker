import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ComponentType, type Ref } from 'react';
import { Text, View } from 'react-native';
import { MODEL_VERSION, type PoseSample } from '@asc/contracts';
import { colors } from '@/theme/tokens';
import nativePoseModule, { getNativePoseCameraView } from '../../modules/pose-camera';
import type {
  NativeAnalyzeResult,
  NativeCameraStatus,
  NativePoseFrame,
} from '../../modules/pose-camera/src/PoseCamera.types';
import type {
  CameraViewProps,
  PoseCameraHandle,
  PoseProvider,
  RawPoseFrame,
  RecordedVideo,
  VideoAnalysisInput,
  VideoAnalysisResult,
} from './types';
import { resolvePoseModelPath } from './poseModel';

export function normalizePermissionResponse(response: unknown): 'granted' | 'denied' | 'unavailable' {
  if (response === true) return 'granted';
  if (response === false) return 'denied';
  if (response === 'granted') return 'granted';
  if (response === 'denied' || response === 'unavailable') return response;
  if (response && typeof response === 'object') {
    const r = response as Record<string, unknown>;
    if (r.granted === true || r.status === 'granted') return 'granted';
    if (r.granted === false || r.status === 'denied' || r.status === 'never_ask_again') return 'denied';
    const camera = r['android.permission.CAMERA'];
    if (camera && typeof camera === 'object') {
      const c = camera as Record<string, unknown>;
      if (c.status === 'granted' || c.granted === true) return 'granted';
    }
  }
  return 'denied';
}

function toRawFrame(frame: NativePoseFrame): RawPoseFrame {
  return {
    timestampMs: frame.timestampNs / 1_000_000,
    width: frame.width,
    height: frame.height,
    rotationDeg: frame.rotationDeg,
    subjectId: frame.subjectId,
    landmarks: frame.landmarks,
  };
}

function toPoseSample(frame: NativePoseFrame, index: number): PoseSample {
  return {
    sampleId: index,
    sourceTimeMs: frame.timestampNs / 1_000_000,
    source: 'FILE',
    frameWidth: frame.width,
    frameHeight: frame.height,
    subjectId: frame.subjectId,
    landmarks: frame.landmarks,
    modelVersion: MODEL_VERSION,
    rotationDeg: frame.rotationDeg,
  };
}

export function mapNativeAnalysisResult(result: NativeAnalyzeResult): VideoAnalysisResult {
  return {
    samples: result.frames.map(toPoseSample),
    durationMs: result.durationMs,
    frameWidth: result.width,
    frameHeight: result.height,
    rotationDeg: result.rotationDeg,
    warnings: result.warnings,
    cancelled: result.cancelled,
  };
}

type NativeViewHandle = { startRecording?: (path: string) => Promise<void>; stopRecording?: () => Promise<{ path: string; durationMs: number } | null> };
type NativeViewProps = Record<string, unknown> & { ref?: Ref<NativeViewHandle> };
const NativeView = getNativePoseCameraView() as unknown as ComponentType<NativeViewProps> | null;

const RealCameraView = forwardRef<PoseCameraHandle, CameraViewProps>(function RealCameraView(props, ref) {
  const { active, side, exercise, showSkeleton = true, style, onRawFrame, onStatus, onError } = props;
  const [modelPath, setModelPath] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const viewRef = useRef<NativeViewHandle | null>(null);

  useEffect(() => {
    let mounted = true;
    resolvePoseModelPath()
      .then((path) => {
        if (!mounted) return;
        if (!nativePoseModule) {
          setFailure('Native pose module is unavailable.');
          return;
        }
        nativePoseModule.setModelPath(path);
        setModelPath(path);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        const message = error instanceof Error ? error.message : 'Could not load the bundled pose model.';
        setFailure(message);
        onError?.(message);
      });
    return () => {
      mounted = false;
    };
  }, [onError]);

  useImperativeHandle(
    ref,
    () => ({
      async startRecording(path: string) {
        if (!viewRef.current?.startRecording) throw new Error('Recording is not supported by this build.');
        await viewRef.current.startRecording(path);
      },
      async stopRecording() {
        if (!viewRef.current?.stopRecording) return null;
        return viewRef.current.stopRecording();
      },
    }),
    [],
  );

  if (!NativeView) {
    return (
      <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }, style]}>
        <Text style={{ color: colors.textMuted }}>Native camera view is not registered in this build.</Text>
      </View>
    );
  }
  if (failure) {
    return (
      <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }, style]}>
        <Text style={{ color: colors.warning }}>{failure}</Text>
      </View>
    );
  }

  const handleStatus = (event: { nativeEvent: NativeCameraStatus }) => {
    const s = event.nativeEvent;
    onStatus?.({
      permission: s.permission === 'denied' ? 'denied' : s.permission === 'granted' ? 'granted' : 'undetermined',
      running: s.running,
      modelReady: s.modelReady,
      message: s.message,
      recording: s.recording,
    });
  };

  return (
    <NativeView
      ref={viewRef}
      modelPath={modelPath ?? ''}
      active={Boolean(active && modelPath)}
      side={side}
      exercise={exercise}
      showSkeleton={showSkeleton}
      style={style}
      onPose={(event: unknown) => onRawFrame?.(toRawFrame((event as { nativeEvent: NativePoseFrame }).nativeEvent))}
      onStatus={handleStatus as unknown as (event: unknown) => void}
      onError={(event: unknown) => onError?.((event as { nativeEvent: { message: string } }).nativeEvent.message)}
    />
  );
});

export function createRealPoseProvider(): PoseProvider {
  return {
    kind: 'real',
    label: 'On-device MediaPipe pose',
    CameraView: RealCameraView,
    async requestCameraPermission() {
      if (!nativePoseModule) return 'unavailable';
      try {
        const response = await nativePoseModule.requestCameraPermission();
        return normalizePermissionResponse(response);
      } catch {
        return 'unavailable';
      }
    },
    async analyzeVideo(input: VideoAnalysisInput, options) {
      if (!nativePoseModule) {
        throw new Error('Native pose module is unavailable in this build.');
      }
      const modelPath = await resolvePoseModelPath();
      nativePoseModule.setModelPath(modelPath);
      const cleanPath = input.path.startsWith('file://') ? input.path : `file://${input.path}`;
      const mod = nativePoseModule;
      const subscription = mod.addListener?.('onAnalysisProgress', (event) => {
        if (options?.cancel?.cancelled) {
          mod.cancelVideoAnalysis();
          return;
        }
        options?.onProgress?.({ progress: event.progress, sampledFrames: event.sampledFrames });
      });
      try {
        const result = await nativePoseModule.analyzeVideoAsync(cleanPath, {
          trimStartMs: input.trimStartMs,
          trimEndMs: input.trimEndMs,
          sampleHz: input.sampleHz ?? 15,
        });
        return mapNativeAnalysisResult(result);
      } finally {
        subscription?.remove();
      }
    },
  };
}
