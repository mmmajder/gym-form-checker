import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { EXERCISES, EXERCISE_LABELS, type Exercise, type Effort, type SetType, type Unit } from '@asc/contracts';
import { cleanWeight, toKg } from '@asc/domain';
import {
  createWorkout,
  getActiveWorkout,
  listSetsForWorkout,
  newId,
  nowIso,
  saveSet,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { buildStoredSet, parseEffortChoice, validateRepCount } from '@/services/session';
import { Banner, Button, Card, Screen, SectionTitle } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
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

export default function ManualEntryScreen() {
  const app = useApp();
  const params = useLocalSearchParams<{ exercise?: string; load?: string; unit?: string; reps?: string }>();
  const [exercise, setExercise] = useState<Exercise>(
    EXERCISES.find((e) => e === single(params.exercise)) ?? 'BACK_SQUAT',
  );
  const [loadInput, setLoadInput] = useState(single(params.load) ?? '');
  const [unit, setUnit] = useState<Unit>(single(params.unit) === 'lb' ? 'lb' : 'kg');
  const [targetInput, setTargetInput] = useState(single(params.reps) ?? '8');
  const [actualInput, setActualInput] = useState('');
  const [setType, setSetType] = useState<SetType>('WORK');
  const [effortChoice, setEffortChoice] = useState<'RPE' | 'RIR' | 'SKIPPED' | 'UNSURE'>('RPE');
  const [effortValue, setEffortValue] = useState('');
  const [pain, setPain] = useState(false);
  const [comfortable, setComfortable] = useState<'UNSET' | 'YES' | 'NO'>('UNSET');
  const [failedRep, setFailedRep] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (app.profile?.units && !single(params.unit)) {
      setUnit(app.profile.units);
    }
  }, [app.profile, params.unit]);

  const parsed = useMemo(() => {
    const loadValue = Number(loadInput.trim());
    const target = validateRepCount(targetInput);
    const actual = validateRepCount(actualInput);
    const loadValid = loadInput.trim().length > 0 && Number.isFinite(loadValue) && loadValue >= 0;
    const loadKg = loadValid ? cleanWeight(toKg(loadValue, unit), 4) : NaN;
    const loadInRange = loadValid && loadKg <= 500;
    let effort: Effort | null = null;
    let effortError: string | null = null;
    if (effortChoice === 'RPE' || effortChoice === 'RIR') {
      effort = parseEffortChoice(effortChoice, effortValue);
      if (!effort) {
        effortError = effortChoice === 'RPE' ? 'Enter RPE from 1 to 10, or choose skipped/unsure.' : 'Enter RIR from 0 to 10, or choose skipped/unsure.';
      }
    } else {
      effort = { type: effortChoice };
    }
    return { loadValue, loadKg, loadInRange, target, actual, effort, effortError };
  }, [loadInput, unit, targetInput, actualInput, effortChoice, effortValue]);

  const save = async () => {
    setError(null);
    if (!parsed.loadInRange) {
      setError('Enter a load between 0 and 500 kg.');
      return;
    }
    if (parsed.target === null || parsed.target < 1) {
      setError('Target reps must be a whole number from 1 to 30.');
      return;
    }
    if (parsed.actual === null) {
      setError('Actual reps must be a whole number from 0 to 30.');
      return;
    }
    if (parsed.effortError || !parsed.effort) {
      setError(parsed.effortError ?? 'Choose an effort.');
      return;
    }
    setBusy(true);
    try {
      const active = await getActiveWorkout();
      const workout = active ?? (await createWorkout());
      const existing = await listSetsForWorkout(workout.id);
      const nextOrder = existing.reduce((max, s) => Math.max(max, s.setOrder + 1), 0);
      const now = nowIso();
      const setId = newId('set');
      const stored = buildStoredSet({
        id: setId,
        workoutId: workout.id,
        exercise,
        mode: 'MANUAL',
        setType,
        setOrder: nextOrder,
        loadKg: parsed.loadKg,
        enteredLoad: cleanWeight(parsed.loadValue, 2),
        enteredUnit: unit,
        targetReps: parsed.target,
        confirmedReps: parsed.actual,
        effort: parsed.effort,
        painReported: pain,
        status: 'COMPLETE',
        startedAt: now,
        endedAt: now,
        reps: [],
        observations: [],
        notes: notes.trim().length > 0 ? notes.trim() : null,
        interrupted: false,
        calibrationId: null,
        analysisVersion: null,
        sourceUri: null,
        revision: 1,
        updatedAt: now,
        comfortable: comfortable === 'UNSET' ? null : comfortable === 'YES',
        failedRepReported: failedRep,
      });
      await saveSet(stored);
      router.replace({ pathname: '/workout/review', params: { setId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the manual set.');
    } finally {
      setBusy(false);
    }
  };

  const chip = (active: boolean) => ({
    borderWidth: 1,
    borderColor: active ? colors.accent : colors.border,
    backgroundColor: active ? colors.accentSoft : colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
    justifyContent: 'center' as const,
  });

  return (
    <Screen>
      {error ? <Banner title="Cannot save the set" message={error} tone="danger" /> : null}
      <Card>
        <SectionTitle>Manual set entry</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          No camera or pose analysis is used. This set has no automatic rep estimate or movement observations; you enter the actual values.
        </Text>
        <Text style={labelStyle}>Lift</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {EXERCISES.map((ex) => (
            <Pressable
              key={ex}
              onPress={() => setExercise(ex)}
              accessibilityRole="button"
              accessibilityState={{ selected: exercise === ex }}
              accessibilityLabel={`Choose ${EXERCISE_LABELS[ex]}`}
              style={chip(exercise === ex)}
            >
              <Text style={{ color: colors.text, fontSize: typography.small }}>
                {exercise === ex ? '✓ ' : ''}
                {EXERCISE_LABELS[ex]}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={labelStyle}>Load</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <TextInput value={loadInput} onChangeText={setLoadInput} keyboardType="decimal-pad" placeholder="e.g. 60" placeholderTextColor={colors.textMuted} accessibilityLabel="Load" style={[inputStyle, { flex: 1 }]} />
          {(['kg', 'lb'] as const).map((u) => (
            <Pressable key={u} onPress={() => setUnit(u)} accessibilityRole="button" accessibilityState={{ selected: unit === u }} accessibilityLabel={`Unit ${u}`} style={chip(unit === u)}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>{unit === u ? `✓ ${u}` : u}</Text>
            </Pressable>
          ))}
        </View>
        {parsed.loadInRange ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>Canonical load: {cleanWeight(parsed.loadKg, 4)} kg</Text>
        ) : null}

        <Text style={labelStyle}>Target reps (1–30)</Text>
        <TextInput value={targetInput} onChangeText={setTargetInput} keyboardType="number-pad" maxLength={2} accessibilityLabel="Target reps" style={inputStyle} />
        <Text style={labelStyle}>Actual reps completed (0–30)</Text>
        <TextInput value={actualInput} onChangeText={setActualInput} keyboardType="number-pad" maxLength={2} accessibilityLabel="Actual reps" style={inputStyle} />

        <Text style={labelStyle}>Set type</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          {(['WORK', 'WARMUP'] as const).map((t) => (
            <Pressable key={t} onPress={() => setSetType(t)} accessibilityRole="button" accessibilityState={{ selected: setType === t }} style={chip(setType === t)}>
              <Text style={{ color: colors.text, fontSize: typography.small }}>{setType === t ? '✓ ' : ''}{t === 'WORK' ? 'Work set' : 'Warm-up'}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={labelStyle}>Effort</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {(['RPE', 'RIR', 'SKIPPED', 'UNSURE'] as const).map((choice) => (
            <Pressable
              key={choice}
              onPress={() => {
                setEffortChoice(choice);
                if (choice === 'SKIPPED' || choice === 'UNSURE') setEffortValue('');
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: effortChoice === choice }}
              accessibilityLabel={`Effort type ${choice}`}
              style={chip(effortChoice === choice)}
            >
              <Text style={{ color: colors.text, fontSize: typography.small }}>{effortChoice === choice ? '✓ ' : ''}{choice}</Text>
            </Pressable>
          ))}
        </View>
        {effortChoice === 'RPE' || effortChoice === 'RIR' ? (
          <TextInput
            value={effortValue}
            onChangeText={setEffortValue}
            keyboardType="decimal-pad"
            placeholder={effortChoice === 'RPE' ? 'RPE 1–10' : 'RIR 0–10'}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={`${effortChoice} value`}
            style={[inputStyle, { marginTop: spacing.sm }]}
          />
        ) : null}

        <Text style={labelStyle}>Pain or discomfort during the set?</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          <Pressable onPress={() => setPain(false)} accessibilityRole="button" accessibilityState={{ selected: !pain }} style={chip(!pain)}><Text style={{ color: colors.text, fontSize: typography.small }}>{!pain ? '✓ ' : ''}No pain</Text></Pressable>
          <Pressable onPress={() => setPain(true)} accessibilityRole="button" accessibilityState={{ selected: pain }} style={chip(pain)}><Text style={{ color: colors.text, fontSize: typography.small }}>{pain ? '✓ ' : ''}Pain / discomfort</Text></Pressable>
        </View>
        {pain ? (
          <Text style={{ color: colors.warning, fontSize: typography.caption }}>
            Reporting pain blocks any load increase. If pain persists or concerns you, stop and seek advice from a qualified professional.
          </Text>
        ) : null}

        <Text style={labelStyle}>Did the set feel comfortable?</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          {(['UNSET', 'YES', 'NO'] as const).map((c) => (
            <Pressable key={c} onPress={() => setComfortable(c)} accessibilityRole="button" accessibilityState={{ selected: comfortable === c }} style={chip(comfortable === c)}>
              <Text style={{ color: colors.text, fontSize: typography.small }}>{comfortable === c ? '✓ ' : ''}{c === 'UNSET' ? 'Not sure' : c === 'YES' ? 'Yes' : 'No'}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={labelStyle}>Did a rep fail or get aborted?</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          <Pressable onPress={() => setFailedRep(false)} accessibilityRole="button" accessibilityState={{ selected: !failedRep }} style={chip(!failedRep)}><Text style={{ color: colors.text, fontSize: typography.small }}>{!failedRep ? '✓ ' : ''}No</Text></Pressable>
          <Pressable onPress={() => setFailedRep(true)} accessibilityRole="button" accessibilityState={{ selected: failedRep }} style={chip(failedRep)}><Text style={{ color: colors.text, fontSize: typography.small }}>{failedRep ? '✓ ' : ''}Yes</Text></Pressable>
        </View>

        <Text style={labelStyle}>Notes (optional)</Text>
        <TextInput value={notes} onChangeText={setNotes} maxLength={400} multiline placeholder="Anything to remember" placeholderTextColor={colors.textMuted} accessibilityLabel="Notes" style={[inputStyle, { minHeight: 72, textAlignVertical: 'top' }]} />
      </Card>
      <Button title="Save manual set" onPress={() => void save()} loading={busy} />
      <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
        Manual sets are labeled as Manual in history and have 0% tracking coverage, so no automated load increase is suggested from them.
      </Text>
    </Screen>
  );
}
