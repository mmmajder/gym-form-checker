import React, { useCallback, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  deleteWorkout,
  getMediaForSet,
  getWorkout,
  listSetsForWorkout,
  type StoredSet,
  type StoredWorkout,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { removeSetAndPrivateMedia } from '@/services/deletion';
import { deletePrivateFile } from '@/services/mediaStorage';
import {
  effortShortLabel,
  exerciseLabel,
  formatDate,
  formatDateTime,
  formatDurationMs,
  formatLoadFromKg,
  formatPercent,
  modeBadge,
} from '@/services/format';
import { Banner, Button, Card, KeyValue, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, spacing, typography } from '@/theme/tokens';

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export default function WorkoutDetailScreen() {
  const app = useApp();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = single(params.id);
  const [workout, setWorkout] = useState<StoredWorkout | null>(null);
  const [sets, setSets] = useState<StoredSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [w, s] = await Promise.all([getWorkout(id), listSetsForWorkout(id)]);
      setWorkout(w);
      setSets(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the workout.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const unit = app.profile?.units ?? 'kg';

  const confirmDeleteSet = (set: StoredSet) => {
    Alert.alert(
      'Delete this set?',
      'The set, its rep events, observations and any private video copy on this device will be removed. If sync is enabled a tombstone is queued for the server.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete set',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await removeSetAndPrivateMedia(set.id);
                await load();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not delete the set.');
              }
            })();
          },
        },
      ],
    );
  };

  const confirmDeleteWorkout = () => {
    if (!workout) return;
    Alert.alert(
      'Delete this workout?',
      'The workout and its sets will be removed from this device. A delete operation is queued if sync is enabled. Sets not linked to this workout are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete workout',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                for (const s of sets) {
                  for (const m of await getMediaForSet(s.id)) deletePrivateFile(m.relativePath);
                }
                await deleteWorkout(workout.id);
                router.replace('/(tabs)/history');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not delete the workout.');
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <Screen>
      {error ? <Banner title="Workout error" message={error} tone="danger" /> : null}
      {loading ? (
        <Card>
          <Text style={{ color: colors.textMuted }}>Loading workout…</Text>
        </Card>
      ) : !workout ? (
        <Card>
          <Text style={{ color: colors.text }}>This workout no longer exists.</Text>
          <Button title="Back to History" variant="secondary" onPress={() => router.replace('/(tabs)/history')} />
        </Card>
      ) : (
        <>
          <Card>
            <SectionTitle>Workout</SectionTitle>
            <KeyValue label="Status" value={workout.status} />
            <KeyValue label="Started" value={formatDateTime(workout.startedAt)} />
            <KeyValue label="Ended" value={workout.endedAt ? formatDateTime(workout.endedAt) : 'Still active'} />
            <KeyValue label="Sets" value={String(sets.length)} />
            {workout.notes ? <KeyValue label="Notes" value={workout.notes} /> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {workout.status === 'ACTIVE' ? (
                <Button
                  title="Continue / finish workout"
                  variant="secondary"
                  onPress={() => router.push({ pathname: '/workout/summary', params: { workoutId: workout.id } })}
                />
              ) : null}
              <Button title="Delete workout" variant="danger" small onPress={confirmDeleteWorkout} />
            </View>
          </Card>

          {sets.length === 0 ? (
            <Card>
              <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
                No sets were saved to this workout.
              </Text>
            </Card>
          ) : (
            sets.map((s) => {
              const durationMs = s.endedAt
                ? Math.max(0, new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime())
                : null;
              return (
                <Card key={s.id}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: typography.body }}>
                      {exerciseLabel(s.exercise)}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' }}>
                      <StatusPill label={modeBadge(s.mode)} tone={s.mode === 'IMPORTED' ? 'info' : s.mode === 'MANUAL' ? 'neutral' : 'good'} />
                      <StatusPill label={s.status} tone={s.status === 'COMPLETE' ? 'good' : s.status === 'INTERRUPTED' ? 'warning' : 'neutral'} icon={s.status === 'COMPLETE' ? '✓' : '–'} />
                    </View>
                  </View>
                  <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                    {formatDate(s.startedAt)} · {formatDurationMs(durationMs)} · target {s.targetReps}
                  </Text>
                  <KeyValue label="Load" value={formatLoadFromKg(s.loadKg, unit)} />
                  <KeyValue label="Confirmed reps" value={s.confirmedReps !== null ? String(s.confirmedReps) : 'Not confirmed'} />
                  <KeyValue label="Automatic estimate" value={s.mode === 'MANUAL' ? 'Not applicable (manual)' : String(s.detectedReps)} />
                  <KeyValue label="Effort" value={effortShortLabel(s.effort)} />
                  <KeyValue label="Coverage" value={formatPercent(s.coverage)} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                    <Button
                      title="Open set"
                      variant="secondary"
                      small
                      onPress={() => router.push({ pathname: '/history/set/[id]', params: { id: s.id } })}
                    />
                    <Button title="Delete set" variant="ghost" small onPress={() => confirmDeleteSet(s)} />
                  </View>
                </Card>
              );
            })
          )}
        </>
      )}
    </Screen>
  );
}
