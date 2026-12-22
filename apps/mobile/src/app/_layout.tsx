import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppProvider } from '@/providers/AppProviders';
import { colors, typography } from '@/theme/tokens';
import { AppText } from '@/components/ui';

export default function RootLayout() {
  return (
    <AppProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
          headerBackTitle: 'Back',
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="workout/setup" options={{ title: 'Set up set' }} />
        <Stack.Screen name="workout/calibrate" options={{ title: 'Calibrate' }} />
        <Stack.Screen name="workout/live" options={{ title: 'Live set' }} />
        <Stack.Screen name="workout/manual" options={{ title: 'Manual set entry' }} />
        <Stack.Screen name="workout/review" options={{ title: 'Set review' }} />
        <Stack.Screen name="workout/rest" options={{ title: 'Rest & coach' }} />
        <Stack.Screen name="workout/summary" options={{ title: 'Summary' }} />
        <Stack.Screen name="history/[id]" options={{ title: 'Workout' }} />
        <Stack.Screen name="history/set/[id]" options={{ title: 'Set details' }} />
      </Stack>
    </AppProvider>
  );
}

export function FullScreenLoading({ message = 'Preparing local storage…' }: { message?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, gap: 12, padding: 24 }}>
      <ActivityIndicator color={colors.accent} />
      <AppText muted style={{ fontSize: typography.small }}>
        {message}
      </AppText>
    </View>
  );
}
