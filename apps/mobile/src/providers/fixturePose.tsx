import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Text, View } from 'react-native';
import { MODEL_VERSION, type Exercise, type PoseSample, type Side } from '@asc/contracts';
import { PRESETS, type SyntheticSequence } from '@asc/test-fixtures';
import { colors } from '@/theme/tokens';
import type {
  CameraViewProps,
  PoseCameraHandle,
  PoseProvider,
  VideoAnalysisInput,
  VideoAnalysisResult,
} from './types';

/**
 * DEVELOPMENT-ONLY fixture pose provider. It replays synthetic sequences so
 * the UI/state machine can be exercised in a simulator without a camera. It is
 * selectable only with an explicit development flag (`POSE_PROVIDER=fixture`)
 * and is clearly labeled in the UI. It is never a production pose source.
 */

function sequenceFor(exercise: Exercise, side: Side): SyntheticSequence {
  switch (exercise) {
    case 'BACK_SQUAT':
      return PRESETS.squatThreeReps();
    case 'FLAT_BENCH':
      return PRESETS.benchThreeReps();
    case 'CONVENTIONAL_DEADLIFT':
      return PRESETS.deadliftThreeReps();
  }
  void side;
}

const FixtureCameraView = forwardRef<PoseCameraHandle, CameraViewProps>(function FixtureCameraView(props, ref) {
  const { exercise, active, onRawFrame, onStatus, side } = props;
  const cursorRef = useRef(0);
  const samplesRef = useRef<PoseSample[]>([]);

  useImperativeHandle(ref, () => ({
    async startRecording() {
      throw new Error('Recording is not available with the fixture pose provider.');
    },
    async stopRecording() {
      return null;
    },
  }));

  useEffect(() => {
    const sequence = sequenceFor(exercise, side);
    samplesRef.current = sequence.samples;
    cursorRef.current = 0;
    onStatus?.({ permission: 'granted', running: active, modelReady: true, message: 'Development fixture poses (synthetic test data)' });
    if (!active) return;
    const startedAt = Date.now();
    const firstT = sequence.samples[0]?.sourceTimeMs ?? 0;
    const timer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const samples = samplesRef.current;
      while (cursorRef.current < samples.length) {
        const sample = samples[cursorRef.current]!;
        if (sample.sourceTimeMs - firstT > elapsed) break;
        cursorRef.current += 1;
        onRawFrame?.({
          timestampMs: sample.sourceTimeMs,
          width: sample.frameWidth,
          height: sample.frameHeight,
          rotationDeg: sample.rotationDeg,
          subjectId: sample.subjectId,
          landmarks: sample.landmarks,
        });
      }
    }, 33);
    return () => {
      clearInterval(timer);
      onStatus?.({ permission: 'granted', running: false, modelReady: true, message: 'Development fixture poses (synthetic test data)' });
    };
  }, [active, exercise, side, onRawFrame, onStatus]);

  return (
    <View
      style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#121820', padding: 16 }, props.style]}
      accessibilityLabel="Development fixture pose preview. Synthetic test data, not a camera."
    >
      <Text style={{ color: colors.accent, fontWeight: '700', marginBottom: 6 }}>DEVELOPMENT FIXTURE</Text>
      <Text style={{ color: colors.textMuted, textAlign: 'center' }}>
        Synthetic pose sequence for {exercise}. No camera is used and nothing here is real measurement data.
      </Text>
    </View>
  );
});

export function createFixturePoseProvider(): PoseProvider {
  return {
    kind: 'fixture',
    label: 'Development fixture poses (synthetic)',
    CameraView: FixtureCameraView,
    async requestCameraPermission() {
      return 'granted';
    },
    async analyzeVideo(input: VideoAnalysisInput, options): Promise<VideoAnalysisResult> {
      const sequence = sequenceFor(input.exercise, input.side);
      const inWindow = sequence.samples.filter(
        (s) => s.sourceTimeMs >= input.trimStartMs && s.sourceTimeMs <= input.trimEndMs,
      );
      const durationMs = Math.max(1, input.trimEndMs - input.trimStartMs);
      const samples: PoseSample[] = [];
      for (let i = 0; i < inWindow.length; i += 1) {
        if (options?.cancel?.cancelled) break;
        const source = inWindow[i]!;
        samples.push({
          ...source,
          sampleId: i,
          source: 'FILE',
          sourceTimeMs: source.sourceTimeMs - input.trimStartMs,
          modelVersion: MODEL_VERSION,
        });
        if (i % 5 === 0) {
          options?.onProgress?.({
            progress: Math.min(1, (source.sourceTimeMs - input.trimStartMs) / durationMs),
            sampledFrames: i + 1,
          });
        }
      }
      options?.onProgress?.({ progress: 1, sampledFrames: samples.length });
      return {
        samples,
        durationMs,
        frameWidth: inWindow[0]?.frameWidth ?? 1280,
        frameHeight: inWindow[0]?.frameHeight ?? 720,
        rotationDeg: 0,
        warnings: ['SYNTHETIC_TEST_FIXTURE: development fixture sequence, not real video analysis.'],
        cancelled: Boolean(options?.cancel?.cancelled),
      };
    },
  };
}
