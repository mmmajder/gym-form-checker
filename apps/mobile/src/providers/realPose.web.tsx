import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { Asset } from 'expo-asset';
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { CameraViewProps, PoseCameraHandle, PoseProvider } from './types';

const WebCamera = forwardRef<PoseCameraHandle, CameraViewProps>(function WebCamera(props, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const focused = useIsFocused();
  const current = useRef(props);
  current.current = props;
  useImperativeHandle(
    ref,
    () => ({
      async startRecording() {
        throw new Error('Recording requires a mobile build.');
      },
      async stopRecording() {
        return null;
      },
    }),
    [],
  );

  useEffect(() => {
    const player = video.current;
    const canvas = overlay.current;
    if (!props.active || !focused || !player || !canvas) return;
    let closed = false;
    let stream: MediaStream | undefined;
    let model: PoseLandmarker | undefined;
    let request = 0;
    let previous = -Infinity;
    let lastVideoTime = -1;

    function stop() {
      closed = true;
      cancelAnimationFrame(request);
      stream?.getTracks().forEach((track) => track.stop());
      player!.srcObject = null;
      model?.close();
      canvas!.getContext('2d')?.clearRect(0, 0, canvas!.width, canvas!.height);
    }
    function fail(error: unknown) {
      if (closed) return;
      stop();
      current.current.onError?.(
        error instanceof Error ? error.message : 'Unable to open the camera.',
      );
    }
    async function start() {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      player!.srcObject = stream;
      await player!.play();
      if (closed) return;
      const files = await FilesetResolver.forVisionTasks('/pose-wasm');
      if (closed) return;
      const asset = Asset.fromModule(require('../../assets/models/pose_landmarker_lite.task'));
      model = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: asset.uri },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
      if (closed) {
        model.close();
        return;
      }
      const detector = model;
      current.current.onStatus?.({ permission: 'granted', running: true, modelReady: true });
      const ctx = canvas!.getContext('2d')!;
      function tick(now: number) {
        if (closed) return;
        try {
          if (
            player!.readyState >= 2 &&
            now - previous >= 65 &&
            player!.currentTime !== lastVideoTime
          ) {
            previous = now;
            lastVideoTime = player!.currentTime;
            const width = player!.videoWidth;
            const height = player!.videoHeight;
            const points = detector.detectForVideo(player!, now).landmarks[0] ?? [];
            if (canvas!.width !== width || canvas!.height !== height) {
              canvas!.width = width;
              canvas!.height = height;
            }
            ctx.clearRect(0, 0, width, height);
            if (current.current.showSkeleton !== false) {
              ctx.strokeStyle = '#65ffbc';
              ctx.lineWidth = 3;
              ctx.beginPath();
              for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) {
                const a = points[start],
                  b = points[end];
                if (!a || !b || a.visibility < 0.65 || b.visibility < 0.65) continue;
                ctx.moveTo(a.x * width, a.y * height);
                ctx.lineTo(b.x * width, b.y * height);
              }
              ctx.stroke();
            }
            current.current.onRawFrame?.({
              timestampMs: now,
              width,
              height,
              subjectId: points.length ? 'subject-1' : null,
              landmarks: points.map(({ x, y, z, visibility }, id) => ({ id, x, y, z, visibility })),
            });
          }
          request = requestAnimationFrame(tick);
        } catch (error) {
          fail(error);
        }
      }
      request = requestAnimationFrame(tick);
    }
    void start().catch(fail);
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [props.active, focused]);

  const layer: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'contain',
  };
  return (
    <View style={props.style}>
      <video ref={video} muted playsInline style={layer} aria-label="Live camera preview" />
      <canvas ref={overlay} style={{ ...layer, pointerEvents: 'none' }} />
    </View>
  );
});

export function createRealPoseProvider(): PoseProvider {
  return {
    kind: 'real',
    label: 'Web camera · MediaPipe Lite',
    CameraView: WebCamera,
    async requestCameraPermission() {
      if (!navigator.mediaDevices?.getUserMedia) return 'unavailable';
      // Request access only when the active view mounts, keeping one stream per session.
      return 'granted';
    },
    async analyzeVideo() {
      throw new Error('Video import requires a mobile build.');
    },
  };
}
