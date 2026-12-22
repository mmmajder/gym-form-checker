import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  EXERCISES,
  EXERCISE_LABELS,
  KG_PER_LB,
  type Exercise,
  type SetType,
  type Unit,
} from '@asc/contracts';
import { cleanWeight, toKg } from '@asc/domain';
import {
  createWorkout,
  getActiveWorkout,
  getRecentConfirmedSet,
  listSetsForWorkout,
  newId,
  nowIso,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { useLiveSession, type LiveSessionConfig } from '@/state/liveSessionStore';
import { Banner, Button, Card, Screen, SectionTitle } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function SetupScreen() {
  const app = useApp();
  const params = useLocalSearchParams<{
    workoutId?: string;
    exercise?: string;
    load?: string;
    reps?: string;
  }>();
  const beginSession = useLiveSession((s) => s.begin);
  const initialExercise = EXERCISES.find((e) => e === single(params.exercise)) ?? 'BACK_SQUAT';
  const [exercise, setExercise] = useState<Exercise>(initialExercise);
  const [loadInput, setLoadInput] = useState('');
  const [unit, setUnit] = useState<Unit>('kg');
  const [targetInput, setTargetInput] = useState(single(params.reps) ?? '8');
  const [setType, setSetType] = useState<SetType>('WORK');
  const [bodyOnly, setBodyOnly] = useState(false);
  const [seedNotice, setSeedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);

  useEffect(() => {
    if (!app.profile || profileLoaded) return;
    setUnit(app.profile.units);
    setProfileLoaded(true);
    if (single(params.load)) {
      setLoadInput(single(params.load) ?? '');
      setSeedNotice('Load seeded from the suggestion you accepted. Check the actual plates before starting.');
    }
  }, [app.profile, profileLoaded, params.load]);

  useEffect(() => {
    if (unit === 'lb') {
      // Keep the displayed number as entered; conversion happens on submit.
    }
  }, [unit]);

  const selectExercise = async (next: Exercise) => {
    setExercise(next);
    if (single(params.load) || bodyOnly || loadInput.trim().length > 0) return;
    try {
      const last = await getRecentConfirmedSet(next);
      if (last) {
        setLoadInput(String(cleanWeight(last.enteredLoad ?? last.loadKg, 2)));
        setTargetInput(String(last.targetReps));
        setSeedNotice('Load and target seeded from your last confirmed set for this lift. Check them before starting.');
      } else {
        setLoadInput('');
        setSeedNotice('No prior confirmed set for this lift. Enter the actual load yourself.');
      }
    } catch {
      /* seeding is optional */
    }
  };

  const parsed = useMemo(() => {
    const value = bodyOnly ? 0 : Number(loadInput.trim());
    const reps = Number(targetInput.trim());
    const loadValid = bodyOnly || (loadInput.trim().length > 0 && Number.isFinite(value) && value >= 0);
    const loadKg = loadValid ? cleanWeight(toKg(value, bodyOnly ? 'kg' : unit), 4) : NaN;
    const repsValid = Number.isInteger(reps) && reps >= 1 && reps <= 30;
    const withinLimit = loadValid && loadKg <= 500;
    return { value, reps, loadValid, loadKg, repsValid, withinLimit };
  }, [bodyOnly, loadInput, targetInput, unit]);

  const start = async () => {
    setError(null);
    if (!parsed.loadValid || !parsed.withinLimit) {
      setError('Enter a load between 0 and 500 kg (or enable the body-only 0 kg trial).');
      return;
    }
    if (!parsed.repsValid) {
      setError('Target reps must be a whole number from 1 to 30.');
      return;
    }
    setBusy(true);
    try {
      const workoutIdParam = single(params.workoutId);
      let workoutId = workoutIdParam;
      if (!workoutId) {
        const active = await getActiveWorkout();
        workoutId = active ? active.id : (await createWorkout()).id;
      } else {
        const active = await getActiveWorkout();
        if (!active) {
          // A workout referenced by the route was already closed; start a fresh one.
          workoutId = (await createWorkout()).id;
        }
      }
      const existingSets = await listSetsForWorkout(workoutId);
      const nextOrder = existingSets.reduce((max, s) => Math.max(max, s.setOrder + 1), 0);
      const enteredLoad = bodyOnly ? 0 : cleanWeight(parsed.value, 2);
      const config: LiveSessionConfig = {
        workoutId,
        setId: newId('set'),
        exercise,
        side: app.profile?.cameraSide ?? 'RIGHT',
        setType: bodyOnly ? 'WARMUP' : setType,
        setOrder: nextOrder,
        loadKg: parsed.loadKg,
        enteredLoad,
        enteredUnit: bodyOnly ? 'kg' : unit,
        targetReps: parsed.reps,
        startedAtIso: nowIso(),
      };
      if (app.pose.kind === 'real' && app.poseReason.toLowerCase().includes('unavailable')) {
        setError(app.poseReason);
        return;
      }
      const permission = await app.pose.requestCameraPermission();
      if (permission !== 'granted') {
        setError(
          permission === 'unavailable'
            ? 'The native pose camera is not available in this build. Use manual entry instead.'
            : 'Camera permission was not granted. Allow camera access in system settings, or use manual entry.',
        );
        return;
      }
      beginSession(config);
      router.push('/workout/calibrate');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the set.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {error ? <Banner title="Cannot start the set" message={error} tone="danger" /> : null}
      {app.pose.kind === 'fixture' ? (
        <Banner
          title="Development fixture mode"
          message="Synthetic test poses are enabled by POSE_PROVIDER=fixture. Results are NOT real pose estimation and are for development UI checks only."
          tone="warning"
        />
      ) : null}
      {app.poseReason && app.poseReason.toLowerCase().includes('unavailable') ? (
        <Banner title="Camera analysis unavailable" message={app.poseReason} tone="warning" />
      ) : null}

      <Card>
        <SectionTitle>Lift</SectionTitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {EXERCISES.map((ex) => {
            const active = ex === exercise;
            return (
              <Pressable
                key={ex}
                onPress={() => void selectExercise(ex)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Choose ${EXERCISE_LABELS[ex]}`}
                style={{
                  borderWidth: 1,
                  borderColor: active ? colors.accent : colors.border,
                  backgroundColor: active ? colors.accentSoft : colors.surfaceAlt,
                  borderRadius: radius.pill,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm,
                  minHeight: 44,
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: colors.text, fontSize: typography.small, fontWeight: active ? '700' : '400' }}>
                  {active ? '✓ ' : ''}
                  {EXERCISE_LABELS[ex]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Side view only. Configure the camera about 2–3 m away, at roughly hip height, with your full body in frame ({app.profile?.cameraSide === 'LEFT' ? 'left' : 'right'} side selected in Settings).
        </Text>
      </Card>

      <Card>
        <SectionTitle>Load and target</SectionTitle>
        {seedNotice ? (
          <Text style={{ color: colors.info, fontSize: typography.caption }}>{seedNotice}</Text>
        ) : null}
        <Pressable
          onPress={() => {
            setBodyOnly((v) => !v);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: bodyOnly }}
          accessibilityLabel="Body-only 0 kg practice trial"
          style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: spacing.xs }}
        >
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: radius.sm,
              borderWidth: 2,
              borderColor: bodyOnly ? colors.accent : colors.borderStrong,
              backgroundColor: bodyOnly ? colors.accentSoft : colors.transparent,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {bodyOnly ? <Text style={{ color: colors.accent, fontWeight: '900' }}>✓</Text> : null}
          </View>
          <Text style={{ color: colors.text, flex: 1, fontSize: typography.small }}>
            Body-only practice trial (0 kg, labeled as WARMUP / zero load)
          </Text>
        </Pressable>

        {!bodyOnly ? (
          <>
            <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.sm }}>Actual total load (bar + plates)</Text>
            <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
              <TextInput
                value={loadInput}
                onChangeText={(v) => {
                  setLoadInput(v);
                  setSeedNotice(null);
                }}
                keyboardType="decimal-pad"
                placeholder="e.g. 60"
                placeholderTextColor={colors.textMuted}
                accessibilityLabel="Entered load"
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: radius.md,
                  paddingHorizontal: spacing.md,
                  color: colors.text,
                  backgroundColor: colors.bgElevated,
                  fontSize: typography.body,
                }}
              />
              {(['kg', 'lb'] as const).map((u) => (
                <Pressable
                  key={u}
                  onPress={() => setUnit(u)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: unit === u }}
                  accessibilityLabel={`Enter load in ${u}`}
                  style={{
                    borderWidth: 1,
                    borderColor: unit === u ? colors.accent : colors.border,
                    backgroundColor: unit === u ? colors.accentSoft : colors.surfaceAlt,
                    borderRadius: radius.md,
                    paddingHorizontal: spacing.md,
                    minHeight: 48,
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{unit === u ? `✓ ${u}` : u}</Text>
                </Pressable>
              ))}
            </View>
            {parsed.loadValid && Number.isFinite(parsed.loadKg) ? (
              <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                Canonical load: {parsed.loadKg} kg{unit === 'lb' ? ` (1 lb = ${KG_PER_LB} kg)` : ''}
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.sm }}>
            Zero-load practice is saved as 0 kg and marked as a WARMUP trial. It never raises a working load.
          </Text>
        )}

        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>Target reps (1–30)</Text>
        <TextInput
          value={targetInput}
          onChangeText={setTargetInput}
          keyboardType="number-pad"
          maxLength={2}
          accessibilityLabel="Target reps"
          style={{
            minHeight: 48,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
            color: colors.text,
            backgroundColor: colors.bgElevated,
            fontSize: typography.body,
          }}
        />

        {!bodyOnly ? (
          <>
            <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>Set type</Text>
            <View style={{ flexDirection: 'row', gap: spacing.xs }}>
              {(['WORK', 'WARMUP'] as const).map((t) => (
                <Pressable
                  key={t}
                  onPress={() => setSetType(t)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: setType === t }}
                  style={{
                    borderWidth: 1,
                    borderColor: setType === t ? colors.accent : colors.border,
                    backgroundColor: setType === t ? colors.accentSoft : colors.surfaceAlt,
                    borderRadius: radius.pill,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.sm,
                    minHeight: 44,
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: colors.text, fontSize: typography.small }}>
                    {setType === t ? '✓ ' : ''}
                    {t === 'WORK' ? 'Work set' : 'Warm-up'}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
      </Card>

      <Button
        title="Continue to camera setup"
        onPress={() => void start()}
        loading={busy}
        disabled={!parsed.loadValid || !parsed.withinLimit || !parsed.repsValid}
      />
      <Button
        title="Log this set manually instead"
        variant="ghost"
        onPress={() =>
          router.push({
            pathname: '/workout/manual',
            params: { exercise, load: loadInput, unit, reps: targetInput },
          })
        }
      />
      <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
        The set is saved locally only after you confirm it in review. Nothing is uploaded unless you enable sync in Settings.
      </Text>
    </Screen>
  );
}
