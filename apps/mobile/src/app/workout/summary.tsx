import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  finishWorkout,
  getActiveWorkout,
  getWorkout,
  listSetsForWorkout,
  type StoredSet,
  type StoredWorkout,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { exerciseLabel, formatDate, formatDateTime, formatLoadFromKg, formatPercent, modeBadge } from '@/services/format';
import { Button, Card, KeyValue, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, spacing, typography } from '@/theme/tokens';

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export default function WorkoutSummaryScreen() {
  const app = useApp();
  const params = useLocalSearchParams<{ workoutId?: string }>();
  const [workout, setWorkout] = useState<StoredWorkout | null>(null);
  const [sets, setSets] = useState<StoredSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const id = single(params.workoutId);
      let w = id ? await getWorkout(id) : null;
      if (!w) w = await getActiveWorkout();
      setWorkout(w);
      setSets(w ? await listSetsForWorkout(w.id) : []);
    } finally {
      setLoading(false);
    }
  }, [params.workoutId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const finish = async () => {
    if (!workout) return;
    setBusy(true);
    try {
      await finishWorkout(workout.id);
      router.replace({ pathname: '/history/[id]', params: { id: workout.id } });
    } finally {
      setBusy(false);
    }
  };

  const unit = app.profile?.units ?? 'kg';
  const completed = sets.filter((s) => s.status === 'COMPLETE' || s.status === 'INTERRUPTED');
  const confirmed = completed.filter((s) => s.confirmedReps !== null);

  return (
    <Screen>
      {loading ? (
        <Card>
          <Text style={{ color: colors.textMuted }}>Loading workout…</Text>
        </Card>
      ) : !workout ? (
        <Card>
          <Text style={{ color: colors.text }}>No active or selected workout.</Text>
          <Button title="Back to Train" onPress={() => router.replace('/(tabs)/train')} />
        </Card>
      ) : (
        <>
          <Card>
            <SectionTitle>Workout summary</SectionTitle>
            <KeyValue label="Started" value={formatDateTime(workout.startedAt)} />
            <KeyValue label="Ended" value={workout.endedAt ? formatDateTime(workout.endedAt) : 'Still active'} />
            <KeyValue label="Status" value={workout.status} />
            <KeyValue label="Saved sets" value={String(sets.length)} />
            <KeyValue label="Confirmed sets" value={String(confirmed.length)} />
            <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
              Workout totals are shown only for confirmed values. Automatic estimates stay separate from confirmed reps.
            </Text>
            {workout.status === 'ACTIVE' ? (
              <Button title="Finish workout" onPress={() => void finish()} loading={busy} />
            ) : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
              <Button title="Start another lift" variant="secondary" onPress={() => router.push('/workout/setup')} />
              <Button title="Back to Train" variant="ghost" onPress={() => router.replace('/(tabs)/train')} />
            </View>
          </Card>
          {completed.map((s) => (
            <Card key={s.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs }}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: typography.body }}>{exerciseLabel(s.exercise)}</Text>
                <StatusPill label={modeBadge(s.mode)} tone="info" />
              </View>
              <KeyValue label="Load" value={formatLoadFromKg(s.loadKg, unit)} />
              <KeyValue label="Confirmed / automatic reps" value={`${s.confirmedReps ?? 'Not confirmed'} / ${s.detectedReps} (target ${s.targetReps})`} />
              <KeyValue label="Coverage" value={formatPercent(s.coverage)} />
              <KeyValue label="Started" value={formatDate(s.startedAt)} />
              <Button
                title="Open set review"
                variant="secondary"
                small
                onPress={() => router.push({ pathname: '/history/set/[id]', params: { id: s.id } })}
              />
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
