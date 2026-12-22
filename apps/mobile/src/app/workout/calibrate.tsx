import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { useApp } from '@/providers/AppProviders';
import { useLiveSession } from '@/state/liveSessionStore';
import { saveCalibration } from '@/db/repository';
import { FramingGuide } from '@/components/SkeletonOverlay';
import { Banner, Button, Card, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { exerciseLabel } from '@/services/format';
import type { RawPoseFrame } from '@/providers/types';
import { colors, radius, spacing, typography } from '@/theme/tokens';

export default function CalibrateScreen() {
  useKeepAwake();
  const app = useApp();
  const config = useLiveSession((s) => s.config);
  const controller = useLiveSession((s) => s.controller);
  const live = useLiveSession((s) => s.live);
  const calibration = useLiveSession((s) => s.calibration);
  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied' | 'unavailable'>('checking');
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedCalibrationRef = useRef<string | null>(null);

  const CameraView = app.pose.CameraView;

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const result = await app.pose.requestCameraPermission();
        if (!mounted) return;
        setPermission(result);
      } catch {
        if (mounted) setPermission('unavailable');
      }
    })();
    return () => {
      mounted = false;
    };
  }, [app.pose]);

  useEffect(() => {
    if (permission === 'granted' && controller && !started) {
      setStarted(true);
      controller.startCalibration();
    }
  }, [permission, controller, started]);

  useEffect(() => {
    if (!calibration) return;
    if (savedCalibrationRef.current === calibration.id) return;
    savedCalibrationRef.current = calibration.id;
    saveCalibration(calibration).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not save calibration locally.');
    });
  }, [calibration]);

  const onRawFrame = useCallback(
    (frame: RawPoseFrame) => {
      controller?.ingestFrame(frame);
    },
    [controller],
  );

  if (!config || !controller || !live) {
    return <Redirect href="/workout/setup" />;
  }

  const armAndContinue = () => {
    if (controller.arm()) {
      router.replace('/workout/live');
    }
  };

  const state = live.engineState;
  const calibrationProgressPct = Math.round(Math.min(1, Math.max(0, live.calibrationProgress)) * 100);
  const qualityTone =
    live.quality === 'GOOD' ? 'good' : live.quality === 'LIMITED' ? 'warning' : 'danger';

  return (
    <Screen scroll={false} padded={false} edges={['left', 'right', 'bottom']}>
      <View style={{ flex: 1, padding: spacing.lg, gap: spacing.md }}>
        {error ? <Banner title="Calibration error" message={error} tone="warning" /> : null}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs }}>
          <Text style={{ color: colors.text, fontSize: typography.heading, fontWeight: '700' }}>
            {exerciseLabel(config.exercise)} · {config.loadKg} kg × {config.targetReps}
          </Text>
          <StatusPill label={`Tracking ${live.quality}`} tone={qualityTone} icon={live.quality === 'GOOD' ? '●' : live.quality === 'LIMITED' ? '!' : '×'} />
        </View>

        {app.pose.kind === 'fixture' ? (
          <Banner
            title="Development fixture poses"
            message="Synthetic test sequence (not real pose estimation). For UI development only."
            tone="warning"
          />
        ) : null}

        <View
          onLayout={(e) => setLayout({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
          style={{ flex: 1, minHeight: 260, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000000', borderWidth: 1, borderColor: colors.border }}
        >
          {permission === 'granted' ? (
            <>
              <CameraView
                exercise={config.exercise}
                side={config.side}
                active={state === 'CALIBRATING' || state === 'READY' || state === 'ARMED'}
                showSkeleton
                style={{ flex: 1 }}
                onRawFrame={onRawFrame}
                onError={(message) => setError(message)}
              />
              {layout.width > 0 && layout.height > 0 ? (
                <FramingGuide
                  width={layout.width}
                  height={layout.height}
                  mode={config.exercise === 'FLAT_BENCH' ? 'BENCH' : 'FULL_BODY'}
                />
              ) : null}
            </>
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {permission === 'checking' ? 'Checking camera permission…' : permission === 'denied' ? 'Camera permission needed' : 'Camera unavailable in this build'}
              </Text>
              <Text style={{ color: colors.textMuted, textAlign: 'center', fontSize: typography.small }}>
                {permission === 'denied'
                  ? 'Allow camera access in system settings to use live analysis, or log this set manually.'
                  : permission === 'unavailable'
                    ? app.poseReason
                    : 'The camera preview appears here once permission is granted.'}
              </Text>
              {permission !== 'checking' ? (
                <Button title="Log manually instead" variant="secondary" onPress={() => router.replace('/workout/manual')} />
              ) : null}
            </View>
          )}
        </View>

        <Card>
          <SectionTitle>Step 1 · Align & hold still</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            Side view, full body in frame. Hold the starting position (standing tall for squat/deadlift, set-up at the floor for deadlift, top position for bench) until calibration completes.
          </Text>
          <View style={{ height: 10, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill, overflow: 'hidden', marginTop: spacing.xs }}>
            <View style={{ width: `${calibrationProgressPct}%`, height: '100%', backgroundColor: colors.accent }} />
          </View>
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
            Calibration {state === 'READY' || state === 'ARMED' || state === 'ACTIVE' ? 'complete' : `${calibrationProgressPct}%`}
            {live.calibrationReasons.length > 0 && state === 'CALIBRATING' ? ` · ${live.calibrationReasons[0]}` : ''}
          </Text>
          {state === 'CALIBRATING' && live.qualityReasons.length > 0 ? (
            <Text style={{ color: colors.warning, fontSize: typography.caption }}>
              Quality: {live.qualityReasons[0]}
            </Text>
          ) : null}

          {state === 'READY' ? (
            <Text style={{ color: colors.accent, fontSize: typography.small, marginTop: spacing.xs }}>
              ✓ Baseline recorded. Arm the set when you are ready — nobody has started recording yet.
            </Text>
          ) : null}

          <View style={{ marginTop: spacing.sm, gap: spacing.sm }}>
            {state === 'READY' ? (
              <Button title="Arm set & continue" onPress={armAndContinue} />
            ) : state === 'ARMED' ? (
              <Button title="Continue to set" onPress={() => router.replace('/workout/live')} />
            ) : (
              <Button title="Waiting for stable starting pose…" onPress={() => undefined} disabled />
            )}
            <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
              <Button
                title="Re-align calibration"
                variant="ghost"
                small
                onPress={() => {
                  controller.startCalibration();
                }}
              />
              <Button
                title="Log manually"
                variant="ghost"
                small
                onPress={() => router.replace('/workout/manual')}
              />
            </View>
          </View>
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
            Arming does not record video or start the set. After arming, the set starts only when you start it yourself (touch or supported voice command) or, with auto-start enabled, on your first clear repetition movement. Calibration checks are a guided alignment, not a mathematical camera calibration.
          </Text>
        </Card>
      </View>
    </Screen>
  );
}
