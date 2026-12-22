import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import {
  CONSENT_VERSION,
  PROVENANCE,
  deleteAllData,
  getProfile,
  listAllMedia,
  listSyncConflicts,
  markFailedOutboxPending,
  outboxStats,
  resolveSyncConflict,
  updateMediaSyncStatus,
  updateProfile,
  type AppProfile,
  type StoredMedia,
  type SyncConflict,
} from '@/db/repository';
import { useApp } from '@/providers/AppProviders';
import { APP_ENV } from '@/providers/AppProviders';
import { clearPairingToken, createApiClientFromProfile, setPairingToken } from '@/services/settings';
import { describeApiError } from '@/services/apiClient';
import { buildExports } from '@/services/exportData';
import { flushOutbox, syncSnapshot } from '@/services/syncClient';
import { deleteAllPrivateMedia, formatBytes, privateMediaFile, storageSnapshot } from '@/services/mediaStorage';
import { exerciseLabel, formatDateTime, modeLabel } from '@/services/format';
import { Banner, Button, Card, KeyValue, Screen, SectionTitle, StatusPill } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { Unit } from '@asc/contracts';

const inputStyle = {
  minHeight: 48,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: radius.md,
  paddingHorizontal: spacing.md,
  color: colors.text,
  backgroundColor: colors.bgElevated,
  fontSize: typography.body,
} as const;

function ToggleRow({
  label,
  hint,
  value,
  onValueChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontSize: typography.body }}>{label}</Text>
        {hint ? <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.surfaceAlt, true: colors.accentSoft }}
        thumbColor={value ? colors.accent : colors.borderStrong}
        accessibilityLabel={label}
        accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      />
    </View>
  );
}

type Snapshot = Awaited<ReturnType<typeof syncSnapshot>>;

export default function SettingsScreen() {
  const app = useApp();
  const profile = app.profile;
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [tokenStored, setTokenStored] = useState(false);
  const [baseUrlStored, setBaseUrlStored] = useState('');
  const [restInput, setRestInput] = useState('');
  const [incrementInput, setIncrementInput] = useState('');
  const [maxLoadInput, setMaxLoadInput] = useState('');
  const [storage, setStorage] = useState({ mediaBytes: 0, availableBytes: 0, totalBytes: 0, files: 0 });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [uploadedMedia, setUploadedMedia] = useState<StoredMedia[]>([]);
  const [healthState, setHealthState] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [snap, cfl, media, token] = await Promise.all([
        syncSnapshot(),
        listSyncConflicts(),
        listAllMedia(),
        import('@/services/settings').then((m) => m.getPairingToken()),
      ]);
      setSnapshot(snap);
      setConflicts(cfl);
      setUploadedMedia(media.filter((m) => m.syncStatus === 'UPLOADED' && !m.remoteDeleted));
      setTokenStored(token.length > 0);
      const st = storageSnapshot();
      setStorage({ ...st, files: media.filter((m) => m.retained).length });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load settings state.');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!profile) return;
    setUrlInput(profile.apiBaseUrl);
    setBaseUrlStored(profile.apiBaseUrl);
    setRestInput(String(profile.defaultRestSeconds));
    setIncrementInput(String(profile.loadIncrementKg));
    setMaxLoadInput(profile.maxLoadKg === null ? '' : String(profile.maxLoadKg));
    setTokenInput('');
  }, [profile]);

  const patch = async (updates: Partial<AppProfile>, label: string) => {
    setError(null);
    setNotice(null);
    try {
      await updateProfile(updates);
      await app.refreshProfile();
      setNotice(`${label} saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not save ${label}.`);
    }
  };

  const saveToken = async () => {
    setError(null);
    setNotice(null);
    const token = tokenInput.trim();
    if (token.length < 8) {
      setError('Paste the development pairing token from the local backend (at least 8 characters).');
      return;
    }
    await setPairingToken(token);
    setTokenInput('');
    setTokenStored(true);
    await app.refreshProfile();
    setNotice('Pairing token stored in the device secure store (not in SQLite).');
  };

  const removeToken = async () => {
    await clearPairingToken();
    setTokenStored(false);
    setHealthState(null);
    await app.refreshProfile();
    setNotice('Pairing token removed from this device.');
  };

  const testConnection = async () => {
    setError(null);
    setNotice(null);
    setHealthState(null);
    setBusy('health');
    try {
      const token = await import('@/services/settings').then((m) => m.getPairingToken());
      if (!profile || !profile.apiBaseUrl.trim() || !token) {
        setError('Add the local backend URL and pairing token first.');
        return;
      }
      const client = createApiClientFromProfile(profile, token);
      const health = await client.health();
      setHealthState(
        `Connected to API ${health.apiVersion} (schema v${health.schemaVersion}). Coach: ${health.capabilities.coach}. Sync: ${health.capabilities.sync ? 'enabled on server' : 'disabled on server'}. Voice: TTS ${health.capabilities.tts ? 'on' : 'off'}, STT ${health.capabilities.stt ? 'on' : 'off'}.`,
      );
    } catch (err) {
      setError(`Connection test failed: ${describeApiError(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    setError(null);
    setNotice(null);
    if (!profile?.syncEnabled || !app.syncProvider || !app.apiClient) {
      setError('Enable backend sync and configure the backend URL and token first.');
      return;
    }
    setBusy('sync');
    try {
      const result = await flushOutbox(app.syncProvider);
      if (result.error) {
        setError(`Sync did not complete: ${result.error}. Pending items stay queued and retry with backoff.`);
      } else {
        setNotice(`Sync pushed ${result.pushed} change(s), ${result.conflicts} conflict(s), ${result.pendingAfter} pending.`);
      }
      await load();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const retryFailed = async () => {
    setBusy('retry');
    try {
      await markFailedOutboxPending();
      setNotice('Failed outbox items moved back to pending for retry.');
      await load();
    } finally {
      setBusy(null);
    }
  };

  const uploadPendingVideos = async () => {
    setError(null);
    setNotice(null);
    if (!profile?.syncEnabled || !profile.videoSyncEnabled) {
      setError('Enable video sync consent in Settings before uploading any video.');
      return;
    }
    const token = await import('@/services/settings').then((m) => m.getPairingToken());
    if (!profile.apiBaseUrl.trim() || !token) {
      setError('Configure the backend URL and pairing token first.');
      return;
    }
    const client = createApiClientFromProfile(profile, token);
    const media = (await listAllMedia()).filter((m) => m.retained && m.syncStatus === 'PENDING');
    if (media.length === 0) {
      setNotice('No queued videos to upload.');
      return;
    }
    setBusy('media');
    let uploaded = 0;
    let failed = 0;
    let lastError = '';
    for (const m of media) {
      try {
        if (!m.sha256) throw new Error('Missing checksum; cannot upload.');
        const file = privateMediaFile(m.relativePath);
        if (!file.exists) throw new Error('Private video file is missing on this device.');
        await client.uploadMedia(
          m.id,
          {
            setId: m.setId,
            mime: m.mime,
            byteSize: m.byteSize,
            durationMs: m.durationMs,
            sha256: m.sha256,
          },
          file.uri,
        );
        await updateMediaSyncStatus(m.id, 'UPLOADED');
        uploaded += 1;
      } catch (err) {
        failed += 1;
        lastError = describeApiError(err);
        await updateMediaSyncStatus(m.id, 'FAILED');
      }
    }
    await load();
    setBusy(null);
    if (failed > 0) setError(`${uploaded} uploaded, ${failed} failed: ${lastError}`);
    else setNotice(`${uploaded} private video(s) uploaded to the local backend.`);
  };

  const deleteRemoteCopy = (m: StoredMedia) => {
    Alert.alert(
      'Delete remote video copy?',
      'The app asks the local backend to delete this video. The private copy on this device is kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete remote copy',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                const token = await import('@/services/settings').then((x) => x.getPairingToken());
                if (!profile || !profile.apiBaseUrl.trim() || !token) throw new Error('Backend not configured.');
                const client = createApiClientFromProfile(profile, token);
                await client.deleteMedia(m.id);
                await updateMediaSyncStatus(m.id, 'DELETED', true);
                setNotice('Remote video copy deleted.');
                await load();
              } catch (err) {
                setError(`Remote delete failed: ${describeApiError(err)}`);
              }
            })();
          },
        },
      ],
    );
  };

  const resolveConflict = async (conflict: SyncConflict, choice: 'keep-local' | 'keep-server') => {
    try {
      await resolveSyncConflict(conflict.id, choice);
      setNotice(
        choice === 'keep-local'
          ? 'Local copy queued as a newer revision. The server already holds its own copy until you sync.'
          : 'Conflict dismissed with the server copy kept. Your local data was not overwritten.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resolve the conflict.');
    }
  };

  const runExport = async (format: 'csv' | 'json') => {
    setError(null);
    setNotice(null);
    setBusy(`export-${format}`);
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        setError('The system share sheet is not available on this device.');
        return;
      }
      const data = await buildExports(Constants.expoConfig?.version ?? '0.1.0');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = new File(Paths.cache, `asc-export-${stamp}.${format}`);
      await file.write(format === 'csv' ? data.csv : data.json);
      await Sharing.shareAsync(file.uri, {
        mimeType: format === 'csv' ? 'text/csv' : 'application/json',
        dialogTitle: format === 'csv' ? 'Export confirmed history CSV' : 'Export structured history JSON',
      });
      setNotice(`Prepared ${format.toUpperCase()} export through the system share sheet.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(null);
    }
  };

  const confirmDeleteAll = () => {
    Alert.alert(
      'Delete all local data?',
      'This removes the local database (workouts, sets, observations, suggestions, coach messages), private videos, queued sync items and the pairing token from this device. If sync was used, remote copies are not guaranteed to be deleted immediately; pending deletions cannot be sent after this reset.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete everything',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy('delete-all');
              setError(null);
              try {
                await clearPairingToken();
                deleteAllPrivateMedia();
                await deleteAllData();
                await app.refreshProfile();
                router.replace('/onboarding');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not delete all local data.');
              } finally {
                setBusy(null);
              }
            })();
          },
        },
      ],
    );
  };

  if (!profile) {
    return (
      <Screen>
        <Card>
          <Text style={{ color: colors.textMuted }}>Profile not loaded yet.</Text>
        </Card>
      </Screen>
    );
  }

  const unit = profile.units;

  return (
    <Screen>
      {error ? <Banner title="Settings" message={error} tone="danger" /> : null}
      {notice ? <Banner title="Saved" message={notice} tone="good" /> : null}
      {healthState ? <Banner title="Connection OK" message={healthState} tone="info" /> : null}

      <Card>
        <SectionTitle>Training preferences</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>Display units</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs }}>
          {(['kg', 'lb'] as const).map((u) => (
            <Pressable
              key={u}
              onPress={() => {
                if (u !== unit) void patch({ units: u as Unit }, 'Display units');
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: unit === u }}
              accessibilityLabel={`Use ${u} for display`}
              style={{
                borderWidth: 1,
                borderColor: unit === u ? colors.accent : colors.border,
                backgroundColor: unit === u ? colors.accentSoft : colors.surfaceAlt,
                borderRadius: radius.pill,
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.sm,
                minHeight: 44,
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.text, fontWeight: '700' }}>{unit === u ? `✓ ${u}` : u}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Canonical values are stored in kg (1 lb = 0.45359237 kg); switching units only changes display and entry.
        </Text>

        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>Side facing the camera</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs }}>
          {(['LEFT', 'RIGHT'] as const).map((s) => (
            <Pressable
              key={s}
              onPress={() => {
                if (s !== profile.cameraSide) void patch({ cameraSide: s }, 'Camera side');
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: profile.cameraSide === s }}
              accessibilityLabel={`Near side ${s === 'LEFT' ? 'left' : 'right'}`}
              style={{
                borderWidth: 1,
                borderColor: profile.cameraSide === s ? colors.accent : colors.border,
                backgroundColor: profile.cameraSide === s ? colors.accentSoft : colors.surfaceAlt,
                borderRadius: radius.pill,
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.sm,
                minHeight: 44,
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.text }}>{profile.cameraSide === s ? `✓ ${s === 'LEFT' ? 'Left' : 'Right'} side` : s === 'LEFT' ? 'Left side' : 'Right side'}</Text>
            </Pressable>
          ))}
        </View>

        <ToggleRow
          label="Auto-start the set on first clear rep"
          hint="When off, you start the set explicitly after arming. Arming alone never starts recording."
          value={profile.autoStart}
          onValueChange={(next) => void patch({ autoStart: next }, 'Auto-start')}
        />
        <ToggleRow
          label="Voice controls"
          hint="Shows the typed voice-command fallback and enables optional speech controls. Speech recognition is never required to train."
          value={profile.voiceEnabled}
          onValueChange={(next) => void patch({ voiceEnabled: next }, 'Voice controls')}
        />
        <ToggleRow
          label="Haptic feedback"
          hint="Light haptics on count cues and rest completion."
          value={profile.hapticsEnabled}
          onValueChange={(next) => void patch({ hapticsEnabled: next }, 'Haptics')}
        />

        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>Rest timer default (seconds, 15–600)</Text>
        <TextInput
          value={restInput}
          onChangeText={setRestInput}
          keyboardType="number-pad"
          maxLength={3}
          accessibilityLabel="Default rest seconds"
          style={inputStyle}
        />
        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>Load increment for suggestions (kg, 0.5–20)</Text>
        <TextInput
          value={incrementInput}
          onChangeText={setIncrementInput}
          keyboardType="decimal-pad"
          accessibilityLabel="Load increment kg"
          style={inputStyle}
        />
        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>Maximum load cap (kg, optional)</Text>
        <TextInput
          value={maxLoadInput}
          onChangeText={setMaxLoadInput}
          keyboardType="decimal-pad"
          placeholder="No cap"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Maximum load kg"
          style={inputStyle}
        />
        <Button
          title="Save rest and progression settings"
          variant="secondary"
          onPress={() => {
            const rest = Number(restInput.trim());
            const inc = Number(incrementInput.trim());
            const max = maxLoadInput.trim().length === 0 ? null : Number(maxLoadInput.trim());
            if (!Number.isInteger(rest) || rest < 15 || rest > 600) {
              setError('Rest seconds must be a whole number from 15 to 600.');
              return;
            }
            if (!Number.isFinite(inc) || inc < 0.5 || inc > 20) {
              setError('Load increment must be between 0.5 and 20 kg.');
              return;
            }
            if (max !== null && (!Number.isFinite(max) || max <= 0 || max > 500)) {
              setError('Maximum load cap must be between 0 and 500 kg, or empty for no cap.');
              return;
            }
            void patch({ defaultRestSeconds: rest, loadIncrementKg: inc, maxLoadKg: max }, 'Training settings');
          }}
        />
      </Card>

      <Card>
        <SectionTitle>Video retention</SectionTitle>
        <ToggleRow
          label="Record video during live sets"
          hint="Off by default. When on, a private copy is kept on this device after you confirm the set. Audio is not recorded with the clip."
          value={profile.videoRetention}
          onValueChange={(next) => void patch({ videoRetention: next }, 'Video recording')}
        />
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Retained clips stay in app-private storage. Imported clips are kept only when you explicitly confirm retention during import.
        </Text>
      </Card>

      <Card>
        <SectionTitle>Local storage</SectionTitle>
        <KeyValue label="Private media" value={formatBytes(storage.mediaBytes)} />
        <KeyValue label="Retained clips" value={String(storage.files)} />
        <KeyValue label="Free space" value={formatBytes(storage.availableBytes)} />
        <KeyValue label="Total space" value={formatBytes(storage.totalBytes)} />
        <KeyValue label="Database" value={`SQLite ${app.storageLabel}`} />
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Everything works locally without a network connection.
        </Text>
      </Card>

      <Card>
        <SectionTitle>Export history</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          CSV contains workouts and confirmed set history. JSON contains structured sets, proposals, media metadata and provenance. Export is user-initiated through the OS share sheet.
        </Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button title="Export CSV" variant="secondary" onPress={() => void runExport('csv')} loading={busy === 'export-csv'} />
          <Button title="Export JSON" variant="secondary" onPress={() => void runExport('json')} loading={busy === 'export-json'} />
        </View>
      </Card>

      <Card>
        <SectionTitle>Local backend & sync (optional)</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Off by default. This connects only to your own development backend on your local network ({'`'}pnpm dev:api{'`'}). On a physical phone, “localhost” is the phone itself — use your computer's LAN address. Cleartext HTTP is for local development only.
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.sm }}>Backend base URL</Text>
        <TextInput
          value={urlInput}
          onChangeText={setUrlInput}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="http://192.168.1.20:4000"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Backend base URL"
          style={inputStyle}
        />
        <Button
          title={urlInput.trim() === baseUrlStored ? 'Backend URL saved' : 'Save backend URL'}
          variant="secondary"
          disabled={urlInput.trim() === baseUrlStored}
          onPress={() => void patch({ apiBaseUrl: urlInput.trim() }, 'Backend URL')}
        />
        <Text style={{ color: colors.textMuted, fontSize: typography.small, marginTop: spacing.md }}>
          Pairing token {tokenStored ? '(stored in secure store)' : '(not set)'}
        </Text>
        <TextInput
          value={tokenInput}
          onChangeText={setTokenInput}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          placeholder="Paste development pairing token"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Pairing token"
          style={inputStyle}
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button title="Save token" variant="secondary" small onPress={() => void saveToken()} disabled={tokenInput.trim().length === 0} />
          <Button title="Test connection" variant="secondary" small onPress={() => void testConnection()} loading={busy === 'health'} />
          {tokenStored ? <Button title="Remove token" variant="ghost" small onPress={() => void removeToken()} /> : null}
        </View>

        <ToggleRow
          label="Enable metadata sync to local backend"
          hint="Uploads set summaries, confirmed reps, observations and proposals. Never raw frames, transcripts, audio or video. Turning this on is your explicit enrolment; turning it off pauses all transfers."
          value={profile.syncEnabled}
          onValueChange={(next) => {
            if (next) {
              Alert.alert(
                'Enable local sync?',
                'Confirmed sets and metadata will be queued and sent to the backend URL you configured. Videos stay on device unless you separately enable video sync. You can turn this off at any time.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Enable sync', onPress: () => void patch({ syncEnabled: true }, 'Backend sync') },
                ],
              );
            } else {
              void patch({ syncEnabled: false }, 'Backend sync');
            }
          }}
        />
        <ToggleRow
          label="Allow private video upload (separate consent)"
          hint="Needed before any queued video can be uploaded. Each retained clip shows its sync status; nothing is uploaded while sync or this setting is off."
          value={profile.videoSyncEnabled}
          disabled={!profile.syncEnabled}
          onValueChange={(next) => {
            if (next) {
              Alert.alert(
                'Allow video uploads?',
                'Retained private clips will be eligible for upload to your local backend. You can delete remote copies later. MP4/MOV clips are stored on the backend computer.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Allow video uploads',
                    onPress: () => void patch({ videoSyncEnabled: true }, 'Video sync consent'),
                  },
                ],
              );
            } else {
              void patch({ videoSyncEnabled: false }, 'Video sync consent');
            }
          }}
        />
        {snapshot ? (
          <>
            <KeyValue label="Pending changes" value={String(snapshot.pending)} />
            <KeyValue label="Failed changes" value={String(snapshot.failed)} />
            <KeyValue label="Queued videos" value={String(snapshot.queuedMedia)} />
            <KeyValue label="Unresolved conflicts" value={String(snapshot.conflicts)} />
            <KeyValue label="Last successful sync" value={snapshot.lastSyncAt ? formatDateTime(snapshot.lastSyncAt) : 'Never'} />
            {snapshot.lastError ? <KeyValue label="Last sync error" value={snapshot.lastError} /> : null}
          </>
        ) : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button title="Sync now" variant="secondary" small onPress={() => void syncNow()} loading={busy === 'sync'} disabled={!profile.syncEnabled} />
          <Button
            title="Upload queued videos"
            variant="secondary"
            small
            onPress={() => void uploadPendingVideos()}
            loading={busy === 'media'}
            disabled={!profile.syncEnabled || !profile.videoSyncEnabled}
          />
          {snapshot && snapshot.failed > 0 ? <Button title="Retry failed changes" variant="ghost" small onPress={() => void retryFailed()} /> : null}
        </View>
        {!profile.syncEnabled ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
            Sync is off: no requests are sent and nothing is queued for upload.
          </Text>
        ) : null}

        {uploadedMedia.length > 0 ? (
          <View style={{ marginTop: spacing.sm, gap: spacing.xs }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>Uploaded videos</Text>
            {uploadedMedia.map((m) => (
              <View key={m.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.xs }}>
                <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                  Set {m.setId} · {m.mime} · {formatBytes(m.byteSize)} · uploaded
                </Text>
                <Button title="Delete remote copy" variant="ghost" small onPress={() => deleteRemoteCopy(m)} />
              </View>
            ))}
          </View>
        ) : null}

        {conflicts.length > 0 ? (
          <View style={{ marginTop: spacing.sm, gap: spacing.xs }}>
            <Text style={{ color: colors.warning, fontWeight: '700' }}>Sync conflicts need your decision</Text>
            <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
              Both copies are kept. Choose which one should win for each conflict; nothing is deleted silently.
            </Text>
            {conflicts.map((c) => (
              <View key={c.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.xs }}>
                <Text style={{ color: colors.text, fontSize: typography.small }}>
                  {c.entityType} {c.entityId}
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                  Server revision {c.serverRevision} vs local revision {c.clientRevision} · detected {formatDateTime(c.detectedAt)}
                </Text>
                <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
                  <Button title="Keep local (resend as newer)" variant="secondary" small onPress={() => void resolveConflict(c, 'keep-local')} />
                  <Button title="Keep server copy" variant="ghost" small onPress={() => void resolveConflict(c, 'keep-server')} />
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </Card>

      <Card>
        <SectionTitle>Optional AI coach & remote speech</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Defaults stay on-device. Remote AI receives only the minimized confirmed set summary; remote speech sends short recorded commands to your local backend.
        </Text>
        <ToggleRow
          label="Allow optional remote AI coach"
          hint={`Only active when COACH_PROVIDER=llm, sync is enabled and the backend is configured (current build flag: ${APP_ENV.coachProvider ?? 'unset (local)'}). Falls back to the offline coach on failure.`}
          value={profile.aiConsent}
          onValueChange={(next) => void patch({ aiConsent: next }, 'AI coach consent')}
        />
        <ToggleRow
          label="Allow optional remote speech-to-text"
          hint={`Only active when VOICE_PROVIDER=external and consent is given (current build flag: ${APP_ENV.voiceProvider ?? 'unset (device)'}). Raw audio is not retained after transcription.`}
          value={profile.externalVoiceConsent}
          onValueChange={(next) => void patch({ externalVoiceConsent: next }, 'Remote speech consent')}
        />
        <KeyValue label="Coach provider in use" value={app.coach.kind === 'llm' ? 'Optional remote AI (with offline fallback)' : 'Offline deterministic coach'} />
        <KeyValue
          label="Speech input"
          value={
            (APP_ENV.voiceProvider ?? '').trim().toLowerCase() === 'external' && profile.externalVoiceConsent
              ? 'Optional remote STT (when backend + sync are configured)'
              : 'Not enabled (typed fallback)'
          }
        />
      </Card>

      <Card>
        <SectionTitle>Model, rules & diagnostics</SectionTitle>
        <KeyValue label="Model" value={PROVENANCE.modelVersion} />
        <KeyValue label="Rules" value={PROVENANCE.rulesVersion} />
        <KeyValue label="Progression policy" value={PROVENANCE.policyVersion} />
        <KeyValue label="Engine config" value="engine-config-v1" />
        <KeyValue label="Database schema" value={`v${PROVENANCE.schemaVersion}`} />
        <KeyValue label="Consent version" value={profile.consentVersion ?? 'Not recorded'} />
        <KeyValue label="Pose provider" value={app.pose.kind === 'fixture' ? 'Development fixture (synthetic)' : app.poseReason.toLowerCase().includes('unavailable') ? 'Unavailable' : 'On-device MediaPipe (real)'} />
        <KeyValue label="Pose detail" value={app.poseReason} />
        <KeyValue label="Pose build flag" value={APP_ENV.poseProvider ?? 'unset (real)'} />
        <KeyValue label="Coach build flag" value={APP_ENV.coachProvider ?? 'unset (local)'} />
        <KeyValue label="Voice build flag" value={APP_ENV.voiceProvider ?? 'unset (device)'} />
        <KeyValue label="App version" value={Constants.expoConfig?.version ?? '0.1.0'} />
        {app.pose.kind === 'fixture' ? (
          <StatusPill label="Synthetic development poses active" tone="warning" icon="!" />
        ) : null}
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          No form or safety score exists in this prototype. Not a medical device.
        </Text>
      </Card>

      <Card tone="danger">
        <SectionTitle>Delete all data</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Removes the local database, all private videos, queued sync items, exports in cache and the pairing token, then returns to the consent screen. Remote copies are not guaranteed to be removed immediately.
        </Text>
        <Button title="Delete all local data…" variant="danger" onPress={confirmDeleteAll} loading={busy === 'delete-all'} />
      </Card>

      <Text style={{ color: colors.textMuted, fontSize: typography.caption, textAlign: 'center' }}>
        AI Strength Coach prototype · consent {CONSENT_VERSION} · {exerciseLabel('BACK_SQUAT')}, {exerciseLabel('FLAT_BENCH')}, {exerciseLabel('CONVENTIONAL_DEADLIFT')} · side view only
      </Text>
      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}
