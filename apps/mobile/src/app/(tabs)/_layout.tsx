import React from 'react';
import { Text, type ColorValue } from 'react-native';
import { Tabs } from 'expo-router/js-tabs';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography } from '@/theme/tokens';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700' },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarStyle: { backgroundColor: colors.bgElevated, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: { fontSize: typography.caption, fontWeight: '700' },
      }}
    >
      <Tabs.Screen
        name="train"
        options={{
          title: 'Train',
          tabBarLabel: 'Train',
          tabBarIcon: ({ color, focused }: { color: ColorValue; focused: boolean }) => (
            <Ionicons name={focused ? 'barbell' : 'barbell-outline'} size={22} color={String(color ?? colors.textMuted)} />
          ),
        }}
      />
      <Tabs.Screen
        name="analyze"
        options={{
          title: 'Analyze',
          tabBarLabel: 'Analyze',
          tabBarIcon: ({ color, focused }: { color: ColorValue; focused: boolean }) => (
            <Ionicons name={focused ? 'videocam' : 'videocam-outline'} size={22} color={String(color ?? colors.textMuted)} />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'History',
          tabBarLabel: 'History',
          tabBarIcon: ({ color, focused }: { color: ColorValue; focused: boolean }) => (
            <Ionicons name={focused ? 'time' : 'time-outline'} size={22} color={String(color ?? colors.textMuted)} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarLabel: 'Settings',
          tabBarIcon: ({ color, focused }: { color: ColorValue; focused: boolean }) => (
            <Ionicons name={focused ? 'settings' : 'settings-outline'} size={22} color={String(color ?? colors.textMuted)} />
          ),
        }}
      />
    </Tabs>
  );
}

export function TabTitle({ children }: { children: string }) {
  return <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>{children}</Text>;
}
