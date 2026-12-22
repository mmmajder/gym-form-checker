import React, { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { EXERCISES, EXERCISE_LABELS, type Exercise } from '@asc/contracts';
import {
  abandonWorkout,
  createWorkout,
  getActiveWorkout,
  getRecentConfirmedSet,
  listSetsForWorkout,
  type StoredSet,
  type StoredWorkout,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { formatDate, formatLoadFromKg, formatPercent } from '@/services/format';
import { Banner, Button, Card, KeyValue, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, spacing, typography } from '@/theme/tokens';

type LastByExercise = Partial<Record<Exercise, StoredSet | null>>;

export default function TrainScreen() {
  const app = useApp();
  const [active, setActive] = useState<StoredWorkout | null>(null);
  const [workoutSets, setWorkoutSets] = useState<StoredSet[]>([]);
  const [lastByExercise, setLastByExercise] = useState<LastByExercise>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const activeWorkout = await getActiveWorkout();
      setActive(activeWorkout);
      setWorkoutSets(activeWorkout ? await listSetsForWorkout(activeWorkout.id) : []);
      const next: LastByExercise = {};
      for (const exercise of EXERCISES) {
        next[exercise] = await getRecentConfirmedSet(exercise);
      }
      setLastByExercise(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load training data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const openSetup = async (exercise?: Exercise) => {
    try {
      let workout = active;
      if (!workout) {
        workout = await createWorkout();
        setActive(workout);
      }
      router.push({
        pathname: '/workout/setup',
        params: { workoutId: workout.id, ...(exercise ? { exercise } : {}) },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start a workout.');
    }
  };

  const discard = async () => {
    if (!active) return;
    try {
      await abandonWorkout(active.id);
      setActive(null);
      setWorkoutSets([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not discard the workout.');
    }
  };

  const unit = app.profile?.units ?? 'kg';

  return (
    <Screen>
      {error ? <Banner title="Something went wrong" message={error} tone="danger" /> : null}

      {active ? (
        <Card tone="accent">
          <SectionTitle>Unfinished workout</SectionTitle>
          <Text style={{ color: colors.text, fontSize: typography.body }}>
            Started {formatDate(active.startedAt)} · {workoutSets.length} set{workoutSets.length === 1 ? '' : 's'} saved
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
            <Button title="Continue workout" onPress={() => void openSetup()} />
            <Button title="Discard workout" variant="ghost" onPress={() => void discard()} />
          </View>
        </Card>
      ) : (
        <Card>
          <SectionTitle>Start a workout</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            Choose a lift below to create a workout. An unfinished workout stays resumable until you finish or discard it.
          </Text>
          <Button title="Log a set manually (no camera)" variant="secondary" onPress={() => router.push('/workout/manual')} />
        </Card>
      )}

      <SectionTitle>Choose a lift</SectionTitle>
      {EXERCISES.map((exercise) => {
        const last = lastByExercise[exercise] ?? null;
        return (
          <Card key={exercise}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
              <Text style={{ color: colors.text, fontSize: typography.heading, fontWeight: '700', flex: 1 }}>
                {EXERCISE_LABELS[exercise]}
              </Text>
              <StatusPill label="Side view" tone="info" icon="◉" />
            </View>
            {last ? (
              <>
                <KeyValue label="Last confirmed set" value={`${formatLoadFromKg(last.loadKg, unit)} × ${last.confirmedReps} reps (target ${last.targetReps})`} />
                <KeyValue label="Date" value={formatDate(last.startedAt)} />
                <KeyValue label="Tracking coverage" value={formatPercent(last.coverage)} />
                <Pressable
                  onPress={() => router.push({ pathname: '/history/set/[id]', params: { id: last.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`View last confirmed ${EXERCISE_LABELS[exercise]} set`}
                  style={{ paddingVertical: spacing.xs }}
                >
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>View last set →</Text>
                </Pressable>
              </>
            ) : (
              <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
                No confirmed set yet. You will enter the load and target reps before starting; body-only practice can be logged as a clearly labeled 0 kg trial.
              </Text>
            )}
            <Button
              title={loading ? 'Loading…' : active ? `Add ${EXERCISE_LABELS[exercise]}` : `Start ${EXERCISE_LABELS[exercise]}`}
              onPress={() => void openSetup(exercise)}
              disabled={loading}
            />
          </Card>
        );
      })}
    </Screen>
  );
}
