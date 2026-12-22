import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { updateProfile, CONSENT_VERSION, nowIso } from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { Banner, Button, Card, SectionTitle, AppText, KeyValue } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';

export default function OnboardingScreen() {
  const app = useApp();
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const begin = async () => {
    if (!agreed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await updateProfile({
        consentVersion: CONSENT_VERSION,
        consentAt: nowIso(),
      });
      await app.refreshProfile();
      router.replace('/(tabs)/train');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save consent.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}>
        <AppText variant="title">AI Strength Coach</AppText>
        <AppText muted>
          An on-device prototype for side-view barbell tracking and conservative suggestions. Read this before using it.
        </AppText>

        {app.fatalError ? <Banner title="Local storage problem" message={app.fatalError} tone="danger" /> : null}

        <Card>
          <SectionTitle>What this prototype does</SectionTitle>
          <AppText variant="small">
            • Estimates body landmarks on this device from the rear camera or an imported video you choose, for back squat, flat bench press and conventional deadlift only.{'\n'}
            • A deterministic rule engine estimates repetition counts and a small set of clearly labeled observations. It does not produce a form or safety score.{'\n'}
            • Video is not uploaded for analysis. Raw frames, landmarks, video and audio are not sent to any AI provider.{'\n'}
            • Sync and the optional AI coach are off by default. Remote speech processing is a separate opt-in.
          </AppText>
        </Card>

        <Card tone="warning">
          <SectionTitle>Important limits</SectionTitle>
          <AppText variant="small">
            • This is a prototype, not a medical device or a substitute for a qualified coach or clinician. Stop if you feel pain and seek advice if concerned.{'\n'}
            • Rep counting and observations can be wrong, especially with occlusion, loose clothing, unusual camera angles or non-standard technique. Always confirm the true rep count.{'\n'}
            • Load suggestions are optional conservative heuristics, never automatic and never a validated training program.
          </AppText>
        </Card>

        <Card>
          <SectionTitle>Data & permissions</SectionTitle>
          <KeyValue label="Storage" value="Local SQLite database and app-private files on this device" />
          <KeyValue label="Camera" value="Requested only when you open live capture" />
          <KeyValue label="Microphone" value="Requested only if you enable optional external speech" />
          <KeyValue label="Backend / sync" value="Off until you configure and opt in in Settings" />
          <AppText variant="caption" muted>
            You can delete all local data, private videos and the pairing token at any time from Settings.
          </AppText>
        </Card>

        <Pressable
          onPress={() => setAgreed((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: agreed }}
          accessibilityLabel="Agree to prototype terms and consent to on-device processing"
          style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', paddingVertical: spacing.sm }}
        >
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: radius.sm,
              borderWidth: 2,
              borderColor: agreed ? colors.accent : colors.borderStrong,
              backgroundColor: agreed ? colors.accentSoft : colors.transparent,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {agreed ? <Text style={{ color: colors.accent, fontWeight: '900' }}>✓</Text> : null}
          </View>
          <Text style={{ color: colors.text, flex: 1, fontSize: typography.body }}>
            I understand this is a prototype with known accuracy limits, and I consent to on-device camera analysis of my exercises under these terms.
          </Text>
        </Pressable>

        {error ? <Banner title="Could not continue" message={error} tone="danger" /> : null}
        <Button title="Agree and continue" onPress={() => void begin()} disabled={!agreed} loading={saving} />
      </ScrollView>
    </SafeAreaView>
  );
}
