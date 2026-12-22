import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect } from 'expo-router';
import { EXERCISES, EXERCISE_LABELS, type Exercise, type Side } from '@asc/contracts';
import { cleanWeight, toKg } from '@asc/domain';
import {
  getActiveWorkout,
  listSetsForWorkout,
  newId,
  nowIso,
  saveMedia,
  saveSet,
  type StoredWorkout,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { runFilePoseSamples } from '@/services/analyze';
import { aggregateCoverage, buildStoredSet, validateRepCount } from '@/services/session';
import { deleteFileIfExists, newRelativeMediaPath, persistPrivateFile } from '@/services/mediaStorage';
import { formatPercent } from '@/services/format';
import { Banner, Button, Card, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const MAX_TRIM_MS = 120_000;

type PickedFile = {
  uri: string;
  name: string;
  size: number | null;
  mime: 'video/mp4' | 'video/quicktime';
};

function mimeFor(name: string, reported: string | null | undefined): 'video/mp4' | 'video/quicktime' | null {
  const lower = name.toLowerCase();
  if (reported === 'video/mp4' || lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (reported === 'video/quicktime' || lower.endsWith('.mov') || lower.endsWith('.qt')) return 'video/quicktime';
  return null;
}

const inputStyle = {
  minHeight: 48,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: radius.md,
  paddingHorizontal: spacing.md,
  color: colors.text,
  backgroundColor: colors.bgElevated,
  fontSize: typography.body,
} as const;

const labelStyle = { color: colors.textMuted, fontSize: typography.small, marginTop: spacing.sm, marginBottom: spacing.xs } as const;

function chip(active: boolean) {
  return {
    borderWidth: 1,
    borderColor: active ? colors.accent : colors.border,
    backgroundColor: active ? colors.accentSoft : colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
    justifyContent: 'center' as const,
  };
}

export default function AnalyzeScreen() {
  const app = useApp();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [exercise, setExercise] = useState<Exercise>('BACK_SQUAT');
  const [side, setSide] = useState<Side>(app.profile?.cameraSide ?? 'RIGHT');
  const [loadInput, setLoadInput] = useState('');
  const [unit, setUnit] = useState<'kg' | 'lb'>(app.profile?.units ?? 'kg');
  const [targetInput, setTargetInput] = useState('8');
  const [trimStart, setTrimStart] = useState('0');
  const [trimEnd, setTrimEnd] = useState('');
  const [retainClip, setRetainClip] = useState(false);
  const [retainConfirmed, setRetainConfirmed] = useState(false);
  const [activeWorkout, setActiveWorkout] = useState<StoredWorkout | null>(null);
  const [progress, setProgress] = useState<{ progress: number; sampledFrames: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelRef = useRef<{ cancelled: boolean }>({ cancelled: false });

  useFocusEffect(
    useCallback(() => {
      getActiveWorkout().then(setActiveWorkout).catch(() => setActiveWorkout(null));
    }, []),
  );

  useEffect(() => {
    if (!app.profile) return;
    setSide(app.profile.cameraSide);
    setUnit(app.profile.units);
  }, [app.profile]);

  useEffect(() => {
    return () => {
      cancelRef.current.cancelled = true;
    };
  }, []);

  const pick = async () => {
    setError(null);
    setNotice(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['video/mp4', 'video/quicktime'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0]!;
      const name = asset.name ?? 'video';
      const mime = mimeFor(name, asset.mimeType);
      if (!mime) {
        setError('Unsupported file type. Choose an MP4 or MOV video (H.264 baseline is the certified prototype format).');
        deleteFileIfExists(asset.uri);
        return;
      }
      if (asset.size && asset.size > MAX_SOURCE_BYTES) {
        setError('That video is larger than the 200 MB prototype limit. Trim it elsewhere first, then import.');
        deleteFileIfExists(asset.uri);
        return;
      }
      setFile({ uri: asset.uri, name, size: asset.size ?? null, mime });
      setRetainClip(false);
      setRetainConfirmed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the file picker.');
    }
  };

  const parsed = useMemo(() => {
    const loadValue = Number(loadInput.trim());
    const loadValid = loadInput.trim().length > 0 && Number.isFinite(loadValue) && loadValue >= 0;
    const loadKg = loadValid ? cleanWeight(toKg(loadValue, unit), 4) : NaN;
    const target = validateRepCount(targetInput);
    const startSec = Number(trimStart.trim());
    const endSec = trimEnd.trim().length > 0 ? Number(trimEnd.trim()) : null;
    const trimStartOk = Number.isFinite(startSec) && startSec >= 0;
    const trimEndOk = endSec === null || (Number.isFinite(endSec) && endSec > startSec);
    const startMs = trimStartOk ? Math.round(startSec * 1000) : 0;
    const windowMs =
      endSec !== null && trimEndOk ? Math.min(MAX_TRIM_MS, Math.round((endSec - startSec) * 1000)) : MAX_TRIM_MS;
    const trimEndMs = startMs + Math.max(1, windowMs);
    return {
      loadValue,
      loadValid: loadValid && loadKg <= 500,
      loadKg,
      targetValid: target !== null && target >= 1,
      target,
      trimStartOk,
      trimEndOk,
      trimStartMs: startMs,
      trimEndMs,
    };
  }, [loadInput, unit, targetInput, trimStart, trimEnd]);

  const startAnalysis = async () => {
    if (!file || busy) return;
    setError(null);
    setNotice(null);
    if (!parsed.loadValid) {
      setError('Enter a load between 0 and 500 kg. Body-only video can use 0 kg but it will be handled as a zero-load set.');
      return;
    }
    if (!parsed.targetValid || parsed.target === null) {
      setError('Target reps must be a whole number from 1 to 30.');
      return;
    }
    if (!parsed.trimStartOk || !parsed.trimEndOk) {
      setError('Trim values must be non-negative seconds, with the end after the start. Maximum analysed window is 120 seconds.');
      return;
    }
    if (app.pose.kind === 'real' && app.poseReason.toLowerCase().includes('unavailable')) {
      setError(app.poseReason);
      return;
    }
    setBusy(true);
    setProgress({ progress: 0, sampledFrames: 0 });
    cancelRef.current = { cancelled: false };
    const setId = newId('set');
    const analysisStartedIso = nowIso();
    try {
      const analysis = await app.pose.analyzeVideo(
        {
          path: file.uri,
          exercise,
          side,
          trimStartMs: parsed.trimStartMs,
          trimEndMs: parsed.trimEndMs,
          sampleHz: 15,
        },
        {
          onProgress: (p) => setProgress(p),
          cancel: cancelRef.current,
        },
      );
      if (analysis.cancelled || cancelRef.current.cancelled) {
        setNotice('Analysis cancelled. No set was saved.');
        deleteFileIfExists(file.uri);
        setFile(null);
        return;
      }
      if (analysis.samples.length === 0) {
        setError('No pose samples could be extracted from the chosen window. Check that the clip shows one person from the side and that the trim range is correct.');
        return;
      }
      const run = runFilePoseSamples({ setId, exercise, side, samples: analysis.samples });
      if (!run.started) {
        setError(
          `Analysis could not establish a set: ${run.warnings.join(' ') || 'Calibration or movement was not clear enough. Try a clip that starts with a still starting position and shows a full repetition.'}`,
        );
        return;
      }
      const now = nowIso();
      const fixture = app.pose.kind === 'fixture';
      const warnings = [...analysis.warnings, ...run.warnings];
      const notesParts: string[] = [];
      if (fixture) notesParts.push('SYNTHETIC TEST FIXTURE: development fixture poses, NOT real video analysis.');
      if (warnings.length > 0) notesParts.push(`Import notes: ${warnings.join(' ')}`);
      const stored = buildStoredSet({
        id: setId,
        workoutId: activeWorkout?.id ?? null,
        exercise,
        mode: 'IMPORTED',
        setType: parsed.loadKg === 0 ? 'WARMUP' : 'WORK',
        setOrder: activeWorkout ? (await listSetsForWorkout(activeWorkout.id)).length : 0,
        loadKg: parsed.loadKg,
        enteredLoad: cleanWeight(parsed.loadValue, 2),
        enteredUnit: unit,
        targetReps: parsed.target,
        confirmedReps: null,
        effort: null,
        painReported: false,
        status: 'COMPLETE',
        startedAt: analysisStartedIso,
        endedAt: now,
        reps: [...run.collected.reps, ...run.collected.partials],
        observations: run.collected.observations,
        notes: notesParts.length > 0 ? notesParts.join(' ') : null,
        interrupted: false,
        calibrationId: run.calibration?.id ?? null,
        analysisVersion: run.calibration?.modelVersion ?? 'pose_landmarker_lite/float16/1+sha256:59929e1d1ee9',
        sourceUri: null,
        revision: 1,
        updatedAt: now,
      });
      if (run.calibration) {
        const { saveCalibration } = await import('@/db/repository');
        await saveCalibration(run.calibration);
      }
      if (retainClip && retainConfirmed) {
        try {
          const mediaId = newId('med');
          const relativePath = newRelativeMediaPath(file.mime, mediaId);
          const persisted = await persistPrivateFile(file.uri, relativePath, file.mime);
          await saveMedia({
            id: mediaId,
            setId,
            relativePath: persisted.relativePath,
            mime: file.mime,
            durationMs: Math.round(analysis.durationMs),
            trimStartMs: parsed.trimStartMs,
            trimEndMs: parsed.trimEndMs,
            byteSize: persisted.byteSize,
            sha256: persisted.sha256,
            retained: true,
            syncStatus: app.profile?.videoSyncEnabled && app.profile?.syncEnabled ? 'PENDING' : 'LOCAL_ONLY',
            remoteDeleted: false,
            createdAt: now,
          });
          stored.sourceUri = persisted.relativePath;
        } catch (persistError) {
          warnings.push(
            `The clip was analysed but could not be kept privately: ${persistError instanceof Error ? persistError.message : 'copy failed'}`,
          );
        }
      }
      await saveSet(stored);
      deleteFileIfExists(file.uri);
      setFile(null);
      setRetainClip(false);
      setRetainConfirmed(false);
      if (warnings.length > 0) setNotice(warnings.join(' '));
      router.push({ pathname: '/history/set/[id]', params: { id: setId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video analysis failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const cancel = () => {
    cancelRef.current.cancelled = true;
    if (app.pose.kind === 'real') {
      import('../../../modules/pose-camera').then((m) => m.PoseCameraModule?.cancelVideoAnalysis()).catch(() => undefined);
    }
  };

  const detectedLabel = progress ? `${Math.round(Math.min(1, progress.progress) * 100)}% · ${progress.sampledFrames} frames` : null;

  void aggregateCoverage;

  return (
    <Screen>
      {error ? <Banner title="Import problem" message={error} tone="danger" /> : null}
      {notice ? <Banner title="Import notes" message={notice} tone="info" /> : null}
      {app.pose.kind === 'fixture' ? (
        <Banner
          title="Development fixture mode"
          message="POSE_PROVIDER=fixture replays synthetic pose sequences instead of analysing your video. Results are clearly marked synthetic and are not measurements of your clip."
          tone="warning"
        />
      ) : null}

      <Card>
        <SectionTitle>Import a lifting video</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Choose one MP4/MOV clip recorded from the side (max 200 MB, analysed window max 120 s). The video is decoded on this device at about 15 samples per second. It is never uploaded for analysis. You will confirm load, reps and effort after analysis.
        </Text>
        <Button title={file ? 'Choose a different video' : 'Choose video from device'} variant="secondary" onPress={() => void pick()} disabled={busy} />
        {file ? (
          <View style={{ marginTop: spacing.xs, gap: 4 }}>
            <StatusPill label={`${file.mime === 'video/quicktime' ? 'MOV' : 'MP4'} selected`} tone="info" icon="●" />
            <Text style={{ color: colors.text, fontSize: typography.small }} numberOfLines={1}>{file.name}</Text>
            <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
              {file.size ? `${(file.size / (1024 * 1024)).toFixed(1)} MB` : 'Size unavailable'} · analysis is on-device
            </Text>
          </View>
        ) : null}
      </Card>

      <Card>
        <SectionTitle>Lift and view</SectionTitle>
        <Text style={labelStyle}>Lift</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {EXERCISES.map((ex) => (
            <Pressable key={ex} onPress={() => setExercise(ex)} accessibilityRole="button" accessibilityState={{ selected: exercise === ex }} accessibilityLabel={`Choose ${EXERCISE_LABELS[ex]}`} style={chip(exercise === ex)}>
              <Text style={{ color: colors.text, fontSize: typography.small }}>{exercise === ex ? '✓ ' : ''}{EXERCISE_LABELS[ex]}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={labelStyle}>Near side to the camera</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          {(['LEFT', 'RIGHT'] as const).map((s) => (
            <Pressable key={s} onPress={() => setSide(s)} accessibilityRole="button" accessibilityState={{ selected: side === s }} accessibilityLabel={`Near side ${s}`} style={chip(side === s)}>
              <Text style={{ color: colors.text, fontSize: typography.small }}>{side === s ? '✓ ' : ''}{s === 'LEFT' ? 'Left side' : 'Right side'}</Text>
            </Pressable>
          ))}
        </View>
      </Card>

      <Card>
        <SectionTitle>Load, target and trim</SectionTitle>
        <Text style={labelStyle}>Confirmed load for this set</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <TextInput value={loadInput} onChangeText={setLoadInput} keyboardType="decimal-pad" placeholder="e.g. 60" placeholderTextColor={colors.textMuted} accessibilityLabel="Load for this set" style={[inputStyle, { flex: 1 }]} />
          {(['kg', 'lb'] as const).map((u) => (
            <Pressable key={u} onPress={() => setUnit(u)} accessibilityRole="button" accessibilityState={{ selected: unit === u }} accessibilityLabel={`Enter load in ${u}`} style={chip(unit === u)}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>{unit === u ? `✓ ${u}` : u}</Text>
            </Pressable>
          ))}
        </View>
        {parsed.loadValid ? <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>Canonical load: {parsed.loadKg} kg</Text> : null}
        <Text style={labelStyle}>Target reps for this set (1–30)</Text>
        <TextInput value={targetInput} onChangeText={setTargetInput} keyboardType="number-pad" maxLength={2} accessibilityLabel="Target reps" style={inputStyle} />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Text style={labelStyle}>Trim start (seconds)</Text>
            <TextInput value={trimStart} onChangeText={setTrimStart} keyboardType="decimal-pad" accessibilityLabel="Trim start seconds" style={inputStyle} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={labelStyle}>Trim end (optional)</Text>
            <TextInput value={trimEnd} onChangeText={setTrimEnd} keyboardType="decimal-pad" placeholder="clip end" placeholderTextColor={colors.textMuted} accessibilityLabel="Trim end seconds" style={inputStyle} />
          </View>
        </View>
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Trim to a single set. If no end is given the first 120 seconds from the start are analysed. Calibration is detected automatically from the stable starting position at the start of the window; the result is shown for your review, never trusted blindly.
        </Text>

        <Pressable onPress={() => setRetainClip((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: retainClip }} accessibilityLabel="Keep a private copy of this clip" style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: spacing.sm }}>
          <View style={{ width: 24, height: 24, borderRadius: radius.sm, borderWidth: 2, borderColor: retainClip ? colors.accent : colors.borderStrong, backgroundColor: retainClip ? colors.accentSoft : colors.transparent, alignItems: 'center', justifyContent: 'center' }}>
            {retainClip ? <Text style={{ color: colors.accent, fontWeight: '900' }}>✓</Text> : null}
          </View>
          <Text style={{ color: colors.text, flex: 1, fontSize: typography.small }}>Keep a private copy of this clip in app storage (optional)</Text>
        </Pressable>
        {retainClip ? (
          <>
            <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
              Without this, the temporary copy is deleted right after analysis. With it, the clip stays only in app-private storage on this device unless you separately enable video sync in Settings.
            </Text>
            <Pressable onPress={() => setRetainConfirmed((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: retainConfirmed }} accessibilityLabel="Confirm keeping a private clip copy" style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: spacing.xs }}>
              <View style={{ width: 24, height: 24, borderRadius: radius.sm, borderWidth: 2, borderColor: retainConfirmed ? colors.accent : colors.borderStrong, backgroundColor: retainConfirmed ? colors.accentSoft : colors.transparent, alignItems: 'center', justifyContent: 'center' }}>
                {retainConfirmed ? <Text style={{ color: colors.accent, fontWeight: '900' }}>✓</Text> : null}
              </View>
              <Text style={{ color: colors.text, flex: 1, fontSize: typography.small }}>I confirm I want the app to store a private copy of this clip.</Text>
            </Pressable>
          </>
        ) : null}
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          {activeWorkout
            ? 'This imported set will be linked to your active workout. Progression still waits for your explicit confirmation.'
            : 'No active workout: this imported set will be saved as a standalone history item.'}
        </Text>
      </Card>

      {busy ? (
        <Card>
          <SectionTitle>Analysing on device…</SectionTitle>
          <Text style={{ color: colors.text }}>{detectedLabel ?? 'Starting…'}</Text>
          <View style={{ height: 10, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill, overflow: 'hidden' }}>
            <View style={{ width: `${progress ? Math.round(Math.min(1, progress.progress) * 100) : 0}%`, height: '100%', backgroundColor: colors.accent }} />
          </View>
          <Button title="Cancel analysis" variant="secondary" onPress={cancel} />
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
            Cancel discards the samples and saves no set. If the analysis itself has not started cancelling, the app stops at the next sample batch.
          </Text>
        </Card>
      ) : (
        <Button
          title={file ? 'Analyse selected window on device' : 'Choose a video first'}
          onPress={() => void startAnalysis()}
          loading={busy}
          disabled={!file || (retainClip && !retainConfirmed)}
        />
      )}
      <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
        No live speech cues are played in import mode. Automatic observations are shown with timestamps and coverage; limited view data is reported as limited, not fabricated.
      </Text>
    </Screen>
  );
}
