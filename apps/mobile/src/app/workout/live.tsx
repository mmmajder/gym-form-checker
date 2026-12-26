import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { parseVoiceCommand, describeVoiceCommand } from '@asc/domain';
import { useApp } from '@/providers/AppProviders';
import { useLiveSession, buildLiveStoredSet } from '@/state/liveSessionStore';
import { newId, nowIso, saveMedia, saveSet } from '@/db/repository';
import {
  deleteFileIfExists,
  newRelativeMediaPath,
  newTempRecordingUri,
  persistPrivateFile,
} from '@/services/mediaStorage';
import { exerciseLabel, formatDurationMs } from '@/services/format';
import { Banner, Button, Card, Screen, SectionTitle, StatusPill } from '@/components/ui';
import type { PoseCameraHandle, RawPoseFrame } from '@/providers/types';
import { colors, radius, spacing, typography } from '@/theme/tokens';

export default function LiveScreen() {
  useKeepAwake();
  const app = useApp();
  const config = useLiveSession((s) => s.config);
  const controller = useLiveSession((s) => s.controller);
  const live = useLiveSession((s) => s.live);
  const calibration = useLiveSession((s) => s.calibration);
  const markEnded = useLiveSession((s) => s.markEnded);
  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied' | 'unavailable'>('checking');
  const [muted, setMuted] = useState(app.cuePlayer.muted);
  const [lastCue, setLastCue] = useState<string | null>(null);
  const [voiceText, setVoiceText] = useState('');
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const cameraRef = useRef<PoseCameraHandle | null>(null);
  const finalizedRef = useRef(false);
  const recordingStartedRef = useRef(false);
  const tempRecordingRef = useRef<{ uri: string; mime: 'video/mp4' | 'video/quicktime' } | null>(null);
  const CameraView = app.pose.CameraView;

  useEffect(() => {
    const unsubscribe = app.cuePlayer.onCueStarted((cue) => {
      setLastCue(cue.text);
    });
    return unsubscribe;
  }, [app.cuePlayer]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const result = await app.pose.requestCameraPermission();
        if (mounted) setPermission(result);
      } catch {
        if (mounted) setPermission('unavailable');
      }
    })();
    return () => {
      mounted = false;
    };
  }, [app.pose]);

  useEffect(() => {
    return () => {
      if (tempRecordingRef.current) {
        deleteFileIfExists(tempRecordingRef.current.uri);
      }
    };
  }, []);

  const onRawFrame = useCallback(
    (frame: RawPoseFrame) => {
      controller?.ingestFrame(frame);
    },
    [controller],
  );

  const shouldRecord = Platform.OS !== 'web' && Boolean(app.profile?.videoRetention) && app.pose.kind === 'real';

  useEffect(() => {
    if (!live || live.engineState !== 'ACTIVE' || !shouldRecord || recordingStartedRef.current) return;
    if (!cameraRef.current) return;
    recordingStartedRef.current = true;
    const temp = newTempRecordingUri('set');
    tempRecordingRef.current = temp;
    cameraRef.current.startRecording(temp.uri).catch((err: unknown) => {
      setRecordingError(
        err instanceof Error
          ? `Video recording could not start: ${err.message}. The set continues without video.`
          : 'Video recording could not start. The set continues without video.',
      );
    });
  }, [live, shouldRecord, config]);

  const finalizeSet = useCallback(
    async (interrupted: boolean) => {
      if (!config || !controller) return;
      const endedAtIso = nowIso();
      markEnded();
      const collected = controller.getCollected();
      const status: 'COMPLETE' | 'INTERRUPTED' = interrupted ? 'INTERRUPTED' : 'COMPLETE';
      const stored = buildLiveStoredSet({
        config,
        collected,
        calibration,
        status,
        endedAtIso,
      });

      // Stop and persist optional video before saving the set row.
      if (recordingStartedRef.current && cameraRef.current && tempRecordingRef.current) {
        try {
          const recorded = await cameraRef.current.stopRecording();
          if (recorded) {
            const mediaId = newId('med');
            const mime = tempRecordingRef.current.mime;
            const relativePath = newRelativeMediaPath(mime, mediaId);
            const persisted = await persistPrivateFile(recorded.path, relativePath, mime);
            await saveMedia({
              id: mediaId,
              setId: stored.id,
              relativePath: persisted.relativePath,
              mime,
              durationMs: Math.round(recorded.durationMs),
              trimStartMs: 0,
              trimEndMs: null,
              byteSize: persisted.byteSize,
              sha256: persisted.sha256,
              retained: true,
              syncStatus: app.profile?.videoSyncEnabled && app.profile?.syncEnabled ? 'PENDING' : 'LOCAL_ONLY',
              remoteDeleted: false,
              createdAt: nowIso(),
            });
            stored.sourceUri = persisted.relativePath;
          }
        } catch (err) {
          setRecordingError(
            err instanceof Error ? `The set was saved but the video was not: ${err.message}` : 'The set was saved but the video was not.',
          );
        } finally {
          deleteFileIfExists(tempRecordingRef.current.uri);
          tempRecordingRef.current = null;
        }
      }

      await saveSet(stored);
      router.replace({ pathname: '/workout/review', params: { setId: stored.id } });
    },
    [app.profile, calibration, config, controller, markEnded],
  );

  useEffect(() => {
    if (!live || finalizedRef.current) return;
    if (live.engineState === 'REVIEW' || live.engineState === 'INTERRUPTED') {
      finalizedRef.current = true;
      void finalizeSet(live.engineState === 'INTERRUPTED').catch((err: unknown) => {
        setLocalNotice(err instanceof Error ? err.message : 'Could not save the set.');
      });
    }
  }, [live, finalizeSet]);

  if (!config || !controller || !live) {
    return <Redirect href="/workout/setup" />;
  }
  if (live.engineState === 'IDLE') {
    return <Redirect href="/workout/setup" />;
  }

  const engineState = live.engineState;
  const voiceContext =
    engineState === 'ARMED'
      ? 'ARMED'
      : engineState === 'ACTIVE' || engineState === 'END_PENDING'
        ? 'ACTIVE'
        : engineState === 'REVIEW' || engineState === 'INTERRUPTED'
          ? 'REVIEW'
          : 'SETUP';

  const runVoice = () => {
    const text = voiceText.trim();
    if (text.length === 0) return;
    const command = parseVoiceCommand(text, voiceContext, {
      displayUnit: app.profile?.units ?? 'kg',
      lastCoachText: lastCue ?? undefined,
    });
    const description = describeVoiceCommand(command, app.profile?.units ?? 'kg');
    setVoiceNote(description);
    switch (command.intent) {
      case 'START_SET':
        if (engineState === 'ARMED') {
          if (controller.startManual()) setLastCue('Set started.');
          else setVoiceNote('Could not start the set. Arm it first.');
        } else {
          setVoiceNote('Starting is only available while the set is armed.');
        }
        break;
      case 'END_SET':
        if (engineState === 'ACTIVE' || engineState === 'END_PENDING') {
          controller.endSet('voice command');
        } else {
          setVoiceNote('There is no active set to end.');
        }
        break;
      case 'MUTE_COACH':
        app.cuePlayer.setMuted(true);
        setMuted(true);
        break;
      case 'SET_WEIGHT':
      case 'SET_TARGET_REPS':
        setVoiceNote(`${description} — load and target are changed in setup, not during a live set.`);
        break;
      case 'SET_ACTUAL_REPS':
      case 'SET_RPE':
      case 'SET_RIR':
        setVoiceNote(`${description} — confirm reps and effort in the review screen after the set.`);
        break;
      default:
        break;
    }
    setVoiceText('');
  };

  const toggleMute = () => {
    const next = !muted;
    app.cuePlayer.setMuted(next);
    setMuted(next);
  };

  const qualityTone = live.quality === 'GOOD' ? 'good' : live.quality === 'LIMITED' ? 'warning' : 'danger';

  return (
    <Screen>
      {engineState === 'READY' ? (
        <Banner
          title="Set is not armed yet"
          message="Return to calibration to arm the set before starting."
          tone="info"
        />
      ) : null}
      {engineState === 'ARMED' ? (
        <Banner
          title="Armed — set not started"
          message={
            app.profile?.autoStart
              ? 'Auto-start is enabled: the set begins when your first clear repetition movement is detected. You can also start now.'
              : 'Start the set yourself with the button below or a supported voice command. Nothing is counted before you start.'
          }
          tone="info"
        />
      ) : null}
      {engineState === 'END_PENDING' || live.endProposed ? (
        <Card tone="accent">
          <Text style={{ color: colors.text, fontWeight: '700' }}>End of set suggested</Text>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            No movement was detected for a while. You can keep going, or end the set now.
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
            <Button title="Keep going" variant="secondary" onPress={() => controller.dismissEndProposal()} />
            <Button title="End set" onPress={() => controller.endSet('end suggested')} />
          </View>
        </Card>
      ) : null}
      {localNotice ? <Banner title="Live set" message={localNotice} tone="warning" /> : null}
      {recordingError ? <Banner title="Recording" message={recordingError} tone="warning" /> : null}
      {live.notice ? <Banner title="Status" message={live.notice} tone="info" /> : null}

      <View
        style={{
          height: 300,
          borderRadius: radius.lg,
          overflow: 'hidden',
          backgroundColor: '#000000',
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        {permission === 'granted' ? (
          <CameraView
            ref={cameraRef}
            exercise={config.exercise}
            side={config.side}
            active={engineState === 'ARMED' || engineState === 'ACTIVE' || engineState === 'END_PENDING'}
            showSkeleton
            style={{ flex: 1 }}
            onRawFrame={onRawFrame}
            onError={(message) => setLocalNotice(message)}
          />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>
              {permission === 'checking' ? 'Checking camera permission…' : permission === 'denied' ? 'Camera permission needed' : 'Camera unavailable'}
            </Text>
            <Text style={{ color: colors.textMuted, textAlign: 'center', fontSize: typography.small }}>
              Rep counting requires the live camera in this build. You can end the set and enter your true reps manually in review.
            </Text>
          </View>
        )}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: spacing.md,
            left: spacing.md,
            right: spacing.md,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <View style={{ backgroundColor: colors.overlay, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}>
            <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>ESTIMATED REPS</Text>
            <Text style={{ color: colors.accent, fontSize: 48, fontWeight: '900', lineHeight: 52 }}>{live.detectedReps}</Text>
            {live.partialReps > 0 ? (
              <Text style={{ color: colors.warning, fontSize: typography.caption }}>{live.partialReps} partial attempt(s)</Text>
            ) : null}
          </View>
          <View style={{ alignItems: 'flex-end', gap: spacing.xs }}>
            <StatusPill label={`Tracking ${live.quality}`} tone={qualityTone} icon={live.quality === 'GOOD' ? '●' : live.quality === 'LIMITED' ? '!' : '×'} />
            {app.pose.kind === 'fixture' ? <StatusPill label="Fixture (synthetic)" tone="warning" icon="!" /> : null}
            {shouldRecord ? <StatusPill label="Video on" tone="info" icon="●" /> : null}
          </View>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', bottom: spacing.md, left: spacing.md, right: spacing.md, flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ color: colors.text, fontSize: typography.small, backgroundColor: colors.overlay, paddingHorizontal: spacing.sm, borderRadius: radius.sm }}>
            {exerciseLabel(config.exercise)} · {config.loadKg} kg × {config.targetReps}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: typography.caption, backgroundColor: colors.overlay, paddingHorizontal: spacing.sm, borderRadius: radius.sm }}>
            {engineState} · {live.phase}
          </Text>
        </View>
      </View>

      <Card>
        <SectionTitle>Controls</SectionTitle>
        {engineState === 'ARMED' ? (
          <Button title="Start set now" onPress={() => controller.startManual()} />
        ) : null}
        {engineState === 'ACTIVE' || engineState === 'END_PENDING' ? (
          <View style={{ gap: spacing.sm }}>
            <Button title="End set" onPress={() => controller.endSet('set ended by user')} />
            <Button title="Interrupt set (something went wrong)" variant="danger" onPress={() => controller.interrupt('user interrupted set')} />
          </View>
        ) : null}
        {engineState === 'READY' || engineState === 'CALIBRATING' ? (
          <Button title="Back to calibration" variant="secondary" onPress={() => router.replace('/workout/calibrate')} />
        ) : null}
        {engineState === 'REVIEW' || engineState === 'INTERRUPTED' ? (
          <Text style={{ color: colors.textMuted }}>Saving set for review…</Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button
            title={muted ? 'Unmute coach' : 'Mute coach'}
            variant="secondary"
            small
            onPress={toggleMute}
            accessibilityLabel={muted ? 'Unmute coach cues' : 'Mute coach cues'}
          />
          <StatusPill label={muted ? 'Coach muted' : 'Cues on'} tone={muted ? 'warning' : 'neutral'} icon={muted ? '×' : '●'} />
        </View>
        {lastCue ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>Last cue: “{lastCue}”</Text>
        ) : (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>No cue spoken yet in this set.</Text>
        )}
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Automatic estimate only. Confirm your true rep count in review; partial attempts are listed separately.
        </Text>
      </Card>

      {app.profile?.voiceEnabled ? (
        <Card>
          <SectionTitle>Voice command (typed fallback)</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            Live speech input is not available in this build; supported commands can be typed here and are parsed by the same deterministic grammar. Available now: “start set”, “end set”, “mute coach”.
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', marginTop: spacing.xs }}>
            <TextInput
              value={voiceText}
              onChangeText={setVoiceText}
              placeholder="e.g. start set"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Typed voice command"
              maxLength={200}
              onSubmitEditing={runVoice}
              style={{
                flex: 1,
                minHeight: 48,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: radius.md,
                paddingHorizontal: spacing.md,
                color: colors.text,
                backgroundColor: colors.bgElevated,
              }}
            />
            <Button title="Run" variant="secondary" onPress={runVoice} disabled={voiceText.trim().length === 0} />
          </View>
          {voiceNote ? <Text style={{ color: colors.info, fontSize: typography.small }}>{voiceNote}</Text> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
