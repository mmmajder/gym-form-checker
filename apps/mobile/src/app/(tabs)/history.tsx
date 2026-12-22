import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { EXERCISES, EXERCISE_LABELS, type Exercise } from '@asc/contracts';
import {
  listRecentSets,
  listWorkouts,
  type StoredSet,
  type StoredWorkout,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import {
  effortShortLabel,
  exerciseLabel,
  formatDate,
  formatLoadFromKg,
  formatPercent,
  modeBadge,
} from '@/services/format';
import { Banner, Button, Card, KeyValue, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';

type ExerciseFilter = 'ALL' | Exercise;

type ObservedSummary = {
  exercise: Exercise;
  confirmedCount: number;
  observedObservations: number;
  limitedObservations: number;
  notAssessedObservations: number;
  setsWithLimitedTracking: number;
  lastConfirmedAt: string | null;
};

function observationStateOf(o: { state: string }): 'OBSERVED' | 'LIMITED' | 'NOT_ASSESSED' {
  if (o.state === 'OBSERVED' || o.state === 'LIMITED' || o.state === 'NOT_ASSESSED') return o.state;
  return 'NOT_ASSESSED';
}

function setStatusTone(status: StoredSet['status']): 'good' | 'warning' | 'neutral' {
  if (status === 'COMPLETE') return 'good';
  if (status === 'INTERRUPTED') return 'warning';
  return 'neutral';
}

export default function HistoryScreen() {
  const app = useApp();
  const [sets, setSets] = useState<StoredSet[]>([]);
  const [workouts, setWorkouts] = useState<StoredWorkout[]>([]);
  const [filter, setFilter] = useState<ExerciseFilter>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [recent, allWorkouts] = await Promise.all([listRecentSets(200), listWorkouts(100)]);
      setSets(recent);
      setWorkouts(allWorkouts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const unit = app.profile?.units ?? 'kg';
  const visibleSets = useMemo(
    () => (filter === 'ALL' ? sets : sets.filter((s) => s.exercise === filter)),
    [sets, filter],
  );

  const summaries = useMemo<ObservedSummary[]>(() => {
    return EXERCISES.map((exercise) => {
      const forExercise = sets.filter((s) => s.exercise === exercise && s.status !== 'DRAFT');
      const confirmed = forExercise.filter((s) => s.confirmedReps !== null);
      let observed = 0;
      let limited = 0;
      let notAssessed = 0;
      for (const s of forExercise) {
        for (const o of s.observations) {
          const st = observationStateOf(o);
          if (st === 'OBSERVED') observed += 1;
          else if (st === 'LIMITED') limited += 1;
          else notAssessed += 1;
        }
      }
      const sortedConfirmed = [...confirmed].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
      return {
        exercise,
        confirmedCount: confirmed.length,
        observedObservations: observed,
        limitedObservations: limited,
        notAssessedObservations: notAssessed,
        setsWithLimitedTracking: forExercise.filter((s) => (s.coverage ?? 0) < 0.6).length,
        lastConfirmedAt: sortedConfirmed[0]?.startedAt ?? null,
      };
    });
  }, [sets]);

  return (
    <Screen>
      {error ? <Banner title="History unavailable" message={error} tone="danger" /> : null}

      <Card>
        <SectionTitle>History</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Automatic estimates and your confirmed values are stored separately. Lists show the confirmed count when you entered one, and the automatic estimate is always labeled.
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm }}>
          {(['ALL', ...EXERCISES] as ExerciseFilter[]).map((f) => {
            const active = filter === f;
            return (
              <Pressable
                key={f}
                onPress={() => setFilter(f)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={f === 'ALL' ? 'Show all lifts' : `Show ${EXERCISE_LABELS[f]}`}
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
                <Text style={{ color: colors.text, fontSize: typography.small }}>
                  {active ? '✓ ' : ''}
                  {f === 'ALL' ? 'All lifts' : EXERCISE_LABELS[f]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>

      {loading ? (
        <Card>
          <Text style={{ color: colors.textMuted }}>Loading local history…</Text>
        </Card>
      ) : null}

      {sets.length === 0 && !loading ? (
        <Card>
          <SectionTitle>No sets yet</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            Confirmed sets and imported clips will appear here. Start a set from Train or import a clip from Analyze.
          </Text>
          <Button title="Go to Train" variant="secondary" onPress={() => router.push('/(tabs)/train')} />
        </Card>
      ) : null}

      {summaries.some((s) => s.confirmedCount > 0 || s.observedObservations + s.limitedObservations > 0) ? (
        <Card>
          <SectionTitle>Observed trends</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            Counts are derived only from confirmed sets and recorded observations. There are no scores or form grades; “limited” means the view did not support an observation.
          </Text>
          {summaries
            .filter((s) => s.confirmedCount > 0 || s.observedObservations + s.limitedObservations + s.notAssessedObservations > 0)
            .map((s) => (
              <View key={s.exercise} style={{ marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border }}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: typography.body }}>
                  {exerciseLabel(s.exercise)}
                </Text>
                <KeyValue label="Confirmed sets (all time)" value={String(s.confirmedCount)} />
                <KeyValue
                  label="Observations: observed / limited / not assessed"
                  value={`${s.observedObservations} / ${s.limitedObservations} / ${s.notAssessedObservations}`}
                />
                <KeyValue label="Sets with limited view coverage" value={String(s.setsWithLimitedTracking)} />
                <KeyValue label="Last confirmed set" value={s.lastConfirmedAt ? formatDate(s.lastConfirmedAt) : '—'} />
              </View>
            ))}
        </Card>
      ) : null}

      {visibleSets.length > 0 ? (
        <>
          <SectionTitle>Sets</SectionTitle>
          {visibleSets.map((s) => {
            const isDraft = s.status === 'DRAFT';
            return (
              <Card key={s.id}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs }}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: typography.body }}>
                    {exerciseLabel(s.exercise)}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' }}>
                    <StatusPill label={modeBadge(s.mode)} tone={s.mode === 'IMPORTED' ? 'info' : s.mode === 'MANUAL' ? 'neutral' : 'good'} icon={s.mode === 'IMPORTED' ? '↑' : s.mode === 'MANUAL' ? '✎' : '●'} />
                    <StatusPill label={s.status} tone={setStatusTone(s.status)} icon={isDraft ? '–' : s.status === 'COMPLETE' ? '✓' : '!'} />
                  </View>
                </View>
                <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                  {formatDate(s.startedAt)}
                  {s.setType === 'WARMUP' ? ' · Warm-up' : ' · Work set'}
                  {s.targetReps ? ` · target ${s.targetReps}` : ''}
                </Text>
                <KeyValue label="Load" value={formatLoadFromKg(s.loadKg, unit)} />
                <KeyValue
                  label="Confirmed reps"
                  value={s.confirmedReps !== null ? String(s.confirmedReps) : 'Not confirmed'}
                />
                <KeyValue
                  label="Automatic estimate"
                  value={s.mode === 'MANUAL' ? 'Not applicable (manual)' : String(s.detectedReps)}
                />
                {s.confirmedReps !== null && s.mode !== 'MANUAL' && s.confirmedReps !== s.detectedReps ? (
                  <Text style={{ color: colors.warning, fontSize: typography.caption }}>
                    Corrected by {s.confirmedReps - s.detectedReps > 0 ? '+' : ''}
                    {s.confirmedReps - s.detectedReps} vs automatic.
                  </Text>
                ) : null}
                <KeyValue label="Effort" value={effortShortLabel(s.effort)} />
                <KeyValue label="Tracking coverage" value={formatPercent(s.coverage)} />
                <Button
                  title={isDraft ? 'Review draft set' : 'Open set details'}
                  variant="secondary"
                  small
                  onPress={() => router.push({ pathname: '/history/set/[id]', params: { id: s.id } })}
                />
              </Card>
            );
          })}
        </>
      ) : !loading && sets.length > 0 ? (
        <Card>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            No sets for this lift yet.
          </Text>
        </Card>
      ) : null}

      {workouts.length > 0 ? (
        <>
          <SectionTitle>Workouts</SectionTitle>
          {workouts.map((w) => (
            <Card key={w.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{formatDate(w.startedAt)}</Text>
                <StatusPill
                  label={w.status === 'ACTIVE' ? 'Active' : w.status === 'COMPLETE' ? 'Complete' : 'Discarded'}
                  tone={w.status === 'ACTIVE' ? 'info' : w.status === 'COMPLETE' ? 'good' : 'neutral'}
                  icon={w.status === 'ACTIVE' ? '●' : w.status === 'COMPLETE' ? '✓' : '–'}
                />
              </View>
              <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                {w.endedAt ? `Ended ${formatDate(w.endedAt)}` : 'In progress'}
              </Text>
              <Button
                title="Open workout"
                variant="secondary"
                small
                onPress={() => router.push({ pathname: '/history/[id]', params: { id: w.id } })}
              />
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
