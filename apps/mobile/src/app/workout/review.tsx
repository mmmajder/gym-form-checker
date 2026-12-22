import React, { useEffect } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useLiveSession } from '@/state/liveSessionStore';
import { SetReviewPanel } from '@/components/SetReviewPanel';
import { Button, Card, Screen } from '@/components/ui';
import { AppText } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export default function ReviewScreen() {
  const params = useLocalSearchParams<{ setId?: string }>();
  const setId = single(params.setId);
  const clearLive = useLiveSession((s) => s.clear);

  useEffect(() => {
    // The live controller is no longer needed once the draft set is stored.
    clearLive();
  }, [clearLive]);

  if (!setId) {
    return (
      <Screen>
        <Card tone="warning">
          <AppText>Missing set reference.</AppText>
          <Button title="Back to Train" onPress={() => router.replace('/(tabs)/train')} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      <SetReviewPanel setId={setId} />
      <Card>
        <AppText variant="small" muted>
          Next steps: take rest and optionally ask the coach, start another set, or finish the workout.
        </AppText>
        <Button title="Rest timer & coach" variant="secondary" onPress={() => router.push({ pathname: '/workout/rest', params: { setId } })} />
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button title="Next set" onPress={() => router.push('/workout/setup')} />
          <Button title="Back to Train" variant="ghost" onPress={() => router.replace('/(tabs)/train')} />
        </View>
      </Card>
    </Screen>
  );
}
