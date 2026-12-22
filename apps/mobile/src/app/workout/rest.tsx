import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useApp } from '@/providers/AppProviders';
import { getSet, type StoredSet } from '@/db/repository';
import { exerciseLabel, formatLoadFromKg } from '@/services/format';
import { Button, Card, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, spacing, typography } from '@/theme/tokens';

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export default function RestScreen() {
  const app = useApp();
  const params = useLocalSearchParams<{ setId?: string }>();
  const setId = single(params.setId);
  const defaultSeconds = Math.max(15, Math.min(600, app.profile?.defaultRestSeconds ?? 120));
  const [secondsLeft, setSecondsLeft] = useState(defaultSeconds);
  const [running, setRunning] = useState(false);
  const [set, setSet] = useState<StoredSet | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!setId) return;
    getSet(setId).then(setSet).catch(() => setSet(null));
  }, [setId]);

  useEffect(() => {
    if (!running) return;
    if (secondsLeft <= 0) {
      setRunning(false);
      if (!doneRef.current) {
        doneRef.current = true;
        if (app.profile?.hapticsEnabled !== false) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        }
      }
      return;
    }
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [running, secondsLeft, app.profile?.hapticsEnabled]);

  const startPause = () => {
    if (secondsLeft <= 0) {
      doneRef.current = false;
      setSecondsLeft(defaultSeconds);
      setRunning(true);
      return;
    }
    setRunning((r) => !r);
  };

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const unit = app.profile?.units ?? 'kg';

  return (
    <Screen>
      <Card>
        <SectionTitle>Rest timer</SectionTitle>
        {set ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            {exerciseLabel(set.exercise)} · {formatLoadFromKg(set.loadKg, unit)} · target {set.targetReps}
          </Text>
        ) : null}
        <Text
          accessibilityLabel={`${minutes} minutes ${seconds} seconds of rest remaining`}
          style={{ color: colors.accent, fontSize: 64, fontWeight: '900', textAlign: 'center', fontVariant: ['tabular-nums'] }}
        >
          {minutes}:{String(seconds).padStart(2, '0')}
        </Text>
        <StatusPill
          label={secondsLeft <= 0 ? 'Rest complete' : running ? 'Counting down' : 'Paused'}
          tone={secondsLeft <= 0 ? 'good' : running ? 'info' : 'neutral'}
          icon={secondsLeft <= 0 ? '✓' : running ? '●' : '–'}
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button title={secondsLeft <= 0 ? 'Restart rest' : running ? 'Pause' : 'Start rest'} onPress={startPause} />
          <Button
            title="Reset"
            variant="secondary"
            onPress={() => {
              setRunning(false);
              doneRef.current = false;
              setSecondsLeft(defaultSeconds);
            }}
          />
        </View>
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Rest length is your choice. This timer never starts or ends a set and makes no training decision.
        </Text>
      </Card>

      <Card>
        <SectionTitle>Questions during rest</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Open questions about the completed set are answered on the set review screen. The coach only sees your confirmed set summary and recorded observations — never video, landmarks or live audio.
        </Text>
        <Button
          title="Open set review & ask coach"
          variant="secondary"
          onPress={() => {
            if (setId) router.push({ pathname: '/workout/review', params: { setId } });
            else router.push('/(tabs)/train');
          }}
        />
        <Button title="Start next set" onPress={() => router.push('/workout/setup')} />
        <Button title="Back to Train" variant="ghost" onPress={() => router.replace('/(tabs)/train')} />
      </Card>
    </Screen>
  );
}
