import React, { useState } from 'react';
import { Alert, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SetReviewPanel } from '@/components/SetReviewPanel';
import { Banner, Button, Card, Screen } from '@/components/ui';
import { colors, spacing, typography } from '@/theme/tokens';
import { getSet } from '@/db/repository';
import { removeSetAndPrivateMedia } from '@/services/deletion';

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export default function SetDetailScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = single(params.id);
  const [error, setError] = useState<string | null>(null);

  const confirmDelete = () => {
    if (!id) return;
    Alert.alert(
      'Delete this set?',
      'The set, its automatic events, observations and any private video copy on this device will be removed. A delete operation is queued if sync is enabled.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete set',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                const existing = await getSet(id);
                await removeSetAndPrivateMedia(id);
                if (existing?.workoutId) {
                  router.replace({ pathname: '/history/[id]', params: { id: existing.workoutId } });
                } else {
                  router.replace('/(tabs)/history');
                }
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not delete the set.');
              }
            })();
          },
        },
      ],
    );
  };

  if (!id) {
    return (
      <Screen>
        <Card>
          <Text style={{ color: colors.text }}>Missing set reference.</Text>
          <Button title="Back to History" variant="secondary" onPress={() => router.replace('/(tabs)/history')} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      {error ? <Banner title="Could not delete the set" message={error} tone="danger" /> : null}
      <SetReviewPanel setId={id} />
      <Card>
        <Button title="Delete this set" variant="danger" onPress={confirmDelete} />
        <Text style={{ color: colors.textMuted, fontSize: typography.caption, marginTop: spacing.sm }}>
          Deleting removes the private clip copy on this device. If sync is enabled, a delete operation is queued and may reach the local backend later.
        </Text>
      </Card>
    </Screen>
  );
}
