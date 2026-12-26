import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { colors } from '@/theme/tokens';
import { initDatabase, getProfile, type AppProfile } from '@/db/repository';
import { cleanupTempRecordings, ensureMediaDirs } from '@/services/mediaStorage';
import { createApiClientFromProfile, getPairingToken } from '@/services/settings';
import type { ApiClient } from '@/services/apiClient';
import type { CoachProvider, CuePlayer, PoseProvider, SpeechInput, SyncProvider } from './types';
import { isExternalVoiceAllowed, selectCoachKind, selectPoseProvider } from './selection';
import { createRealPoseProvider } from './realPose';
import { createFixturePoseProvider } from './fixturePose';
import { createUnavailablePoseProvider } from './unavailable';
import { getSharedCuePlayer } from './cuePlayer';
import { useSpeechInput } from './speech';
import { createCoachProvider } from './coach';
import { isNativePoseAvailable } from '../../modules/pose-camera';

export const APP_ENV = {
  poseProvider: process.env.EXPO_PUBLIC_POSE_PROVIDER ?? process.env.POSE_PROVIDER,
  coachProvider: process.env.EXPO_PUBLIC_COACH_PROVIDER ?? process.env.COACH_PROVIDER,
  voiceProvider: process.env.EXPO_PUBLIC_VOICE_PROVIDER ?? process.env.VOICE_PROVIDER,
};

export type AppContextValue = {
  ready: boolean;
  fatalError: string | null;
  profile: AppProfile | null;
  refreshProfile: () => Promise<void>;
  pose: PoseProvider;
  poseReason: string;
  cuePlayer: CuePlayer;
  speech: SpeechInput;
  coach: CoachProvider;
  apiClient: ApiClient | null;
  syncProvider: SyncProvider | null;
  token: string;
  storageLabel: string;
};

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}

export function buildPoseProvider(profile: AppProfile | null): { pose: PoseProvider; poseReason: string } {
  void profile;
  const selection = selectPoseProvider({
    requested: APP_ENV.poseProvider,
    isDev: typeof __DEV__ !== 'undefined' ? __DEV__ : false,
    nativeAvailable: Platform.OS === 'web' ? !!navigator.mediaDevices?.getUserMedia : isNativePoseAvailable(),
  });
  if (selection.kind === 'fixture') {
    return { pose: createFixturePoseProvider(), poseReason: selection.reason };
  }
  if (selection.kind === 'real') {
    return { pose: createRealPoseProvider(), poseReason: selection.reason };
  }
  return { pose: createUnavailablePoseProvider(selection.reason), poseReason: selection.reason };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [profile, setProfile] = useState<AppProfile | null>(null);
  const [token, setToken] = useState('');
  const cuePlayer = useMemo(() => getSharedCuePlayer(), []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await initDatabase();
        if (Platform.OS !== 'web') {
          ensureMediaDirs();
          cleanupTempRecordings();
        }
        const [p, t] = await Promise.all([getProfile(), getPairingToken()]);
        if (!mounted) return;
        setProfile(p);
        setToken(t);
        setReady(true);
      } catch (error) {
        if (!mounted) return;
        setFatalError(error instanceof Error ? error.message : 'Could not open local storage.');
        setReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    const [p, t] = await Promise.all([getProfile(), getPairingToken()]);
    setProfile(p);
    setToken(t);
  }, []);

  const pose = useMemo(() => buildPoseProvider(profile), [profile]);

  const apiClient = useMemo(() => {
    if (!profile || profile.apiBaseUrl.trim().length === 0) return null;
    return createApiClientFromProfile(profile, token);
  }, [profile, token]);

  const externalEnabled = profile
    ? isExternalVoiceAllowed({
        requested: APP_ENV.voiceProvider,
        externalVoiceConsent: profile.externalVoiceConsent,
        syncEnabled: profile.syncEnabled,
        hasBaseUrl: profile.apiBaseUrl.trim().length > 0,
      })
    : false;
  const speech = useSpeechInput({ externalEnabled, apiClient });

  const coach = useMemo(
    () =>
      profile
        ? createCoachProvider({
            kind: selectCoachKind(APP_ENV.coachProvider, profile.aiConsent),
            apiClient,
            aiConsent: profile.aiConsent,
            syncEnabled: profile.syncEnabled,
          })
        : createCoachProvider({ kind: 'local', apiClient: null, aiConsent: false, syncEnabled: false }),
    [profile, apiClient],
  );

  const syncProvider = useMemo<SyncProvider | null>(() => {
    if (!apiClient || !profile?.syncEnabled) return null;
    return {
      push: (batch) => apiClient.syncBatch(batch),
      changes: async (cursor) => {
        const result = await apiClient.changes(cursor);
        return { changes: result.changes, cursor: result.cursor, hasMore: result.hasMore };
      },
    };
  }, [apiClient, profile?.syncEnabled]);

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      fatalError,
      profile,
      refreshProfile,
      pose: pose.pose,
      poseReason: pose.poseReason,
      cuePlayer,
      speech,
      coach,
      apiClient,
      syncProvider,
      token,
      storageLabel: `${Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : Platform.OS} · local SQLite (asc.db)`,
    }),
    [ready, fatalError, profile, refreshProfile, pose, cuePlayer, speech, coach, apiClient, syncProvider, token],
  );

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, gap: 12, padding: 24 }}>
        <ActivityIndicator color={colors.accent} />
        <Text style={{ color: colors.textMuted, fontSize: 13 }}>Preparing local storage…</Text>
      </View>
    );
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
