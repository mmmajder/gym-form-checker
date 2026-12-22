import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View, StyleSheet } from 'react-native';
import type { Effort, ObservationState, RepEvent } from '@asc/contracts';
import { PROPOSAL_POLICY_V1, proposeNext } from '@asc/domain';
import { useApp } from '@/providers/AppProviders';
import {
  getMediaForSet,
  getSet,
  listPriorWorkSets,
  listProposalsForSet,
  newId,
  nowIso,
  saveProposal,
  saveSet,
  type StoredMedia,
  type StoredProposal,
  type StoredSet,
} from '@/db/repository';
import {
  applyProposalDecision,
  buildProgressionInput,
  parseEffortChoice,
  storedProposalFromResult,
  validateRepCount,
} from '@/services/session';
import { mediaUriIfExists } from '@/services/mediaStorage';
import {
  effortLabel,
  exerciseLabel,
  formatDateTime,
  formatDurationMs,
  formatLoadFromKg,
  formatMetricValue,
  formatPercent,
  modeBadge,
  modeLabel,
  observationLabel,
  observationStateLabel,
  observationStateTone,
  repMetricRows,
  repPhaseRows,
  timestampRange,
} from '@/services/format';
import { Button, Card, Divider, KeyValue, SectionTitle, StatusPill } from './ui';
import { MediaPlayer } from './MediaPlayer';
import { CoachPanel } from './CoachPanel';
import { colors, radius, spacing, typography } from '@/theme/tokens';

type EffortChoice = 'RPE' | 'RIR' | 'SKIPPED' | 'UNSURE';

function initialEffortChoice(set: StoredSet): EffortChoice {
  return set.effort?.type ?? 'RPE';
}

function initialEffortValue(set: StoredSet): string {
  if (!set.effort) return '';
  if (set.effort.type === 'RPE' || set.effort.type === 'RIR') return String(set.effort.value);
  return '';
}

function decisionTone(reasonCode: string): 'good' | 'warning' | 'info' | 'neutral' | 'danger' {
  if (reasonCode === 'PAIN_REPORTED') return 'danger';
  if (reasonCode === 'NEXT_SESSION_INCREASE') return 'good';
  if (reasonCode.includes('REDUCE') || reasonCode.startsWith('HIGH_EFFORT') || reasonCode.startsWith('MISSED_TARGET') || reasonCode.startsWith('FAILED')) {
    return 'warning';
  }
  if (reasonCode.includes('HOLD') || reasonCode === 'KEEP_WITHIN_WORKOUT') return 'info';
  return 'neutral';
}

export function SetReviewPanel({ setId }: { setId: string }) {
  const app = useApp();
  const [set, setSet] = useState<StoredSet | null>(null);
  const [media, setMedia] = useState<StoredMedia[]>([]);
  const [priorSets, setPriorSets] = useState<StoredSet[]>([]);
  const [proposals, setProposals] = useState<StoredProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [repsText, setRepsText] = useState('');
  const [effortChoice, setEffortChoice] = useState<EffortChoice>('RPE');
  const [effortText, setEffortText] = useState('');
  const [pain, setPain] = useState(false);
  const [comfortable, setComfortable] = useState<'YES' | 'NO' | 'UNSET'>('UNSET');
  const [failedRep, setFailedRep] = useState(false);
  const [notes, setNotes] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [scope, setScope] = useState<'NEXT_SET' | 'NEXT_SESSION'>('NEXT_SET');
  const [selectedRepId, setSelectedRepId] = useState<string | null>(null);
  const [skeletonOn, setSkeletonOn] = useState(false);
  const [editProposal, setEditProposal] = useState<{ load: string; reps: string } | null>(null);

  const applyLoadedSet = useCallback((loaded: StoredSet) => {
    setSet(loaded);
    setRepsText(loaded.confirmedReps !== null ? String(loaded.confirmedReps) : String(loaded.detectedReps));
    setEffortChoice(initialEffortChoice(loaded));
    setEffortText(initialEffortValue(loaded));
    setPain(loaded.painReported);
    setComfortable(loaded.comfortable === null ? 'UNSET' : loaded.comfortable ? 'YES' : 'NO');
    setFailedRep(loaded.failedRepReported);
    setNotes(loaded.notes ?? '');
    setScope(loaded.mode === 'IMPORTED' ? 'NEXT_SESSION' : 'NEXT_SET');
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [loaded, loadedMedia, prior, props] = await Promise.all([
        getSet(setId),
        getMediaForSet(setId),
        (async () => {
          const current = await getSet(setId);
          return current ? listPriorWorkSets(current.exercise, current.id) : [];
        })(),
        listProposalsForSet(setId),
      ]);
      if (!loaded) {
        setLoadError('This set no longer exists.');
        return;
      }
      applyLoadedSet(loaded);
      setMedia(loadedMedia);
      setPriorSets(prior);
      setProposals(props);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load the set.');
    } finally {
      setLoading(false);
    }
  }, [setId, applyLoadedSet]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const latestProposed = useMemo(
    () => proposals.find((p) => p.state === 'PROPOSED') ?? null,
    [proposals],
  );
  const repList = useMemo(() => {
    if (!set) return [];
    return [...set.reps].sort((a, b) => (a.index - b.index));
  }, [set]);
  const selectedRep = useMemo(() => {
    if (repList.length === 0) return null;
    return repList.find((r) => r.id === selectedRepId) ?? repList[0] ?? null;
  }, [repList, selectedRepId]);

  const saveConfirmation = async (): Promise<StoredSet | null> => {
    if (!set || !app.profile) return null;
    setInputError(null);
    setSaveNotice(null);
    setSaveError(null);
    const confirmedReps = validateRepCount(repsText);
    if (confirmedReps === null) {
      setInputError('Enter a whole rep count from 0 to 30.');
      return null;
    }
    let effort: Effort | null;
    if (effortChoice === 'RPE' || effortChoice === 'RIR') {
      const parsed = parseEffortChoice(effortChoice, effortText);
      if (!parsed) {
        setInputError(
          effortChoice === 'RPE'
            ? 'RPE must be between 1 and 10.'
            : 'RIR must be between 0 and 10.',
        );
        return null;
      }
      effort = parsed;
    } else {
      effort = { type: effortChoice };
    }
    setBusy(true);
    try {
      const now = nowIso();
      const updated: StoredSet = {
        ...set,
        confirmedReps,
        effort,
        effortConflicted: false,
        painReported: pain,
        comfortable: comfortable === 'UNSET' ? null : comfortable === 'YES',
        failedRepReported: failedRep,
        notes: notes.trim().length > 0 ? notes.trim() : null,
        status: set.status === 'DRAFT' ? 'COMPLETE' : set.status,
        endedAt: set.endedAt ?? now,
        revision: set.revision + 1,
        updatedAt: now,
      };
      await saveSet(updated);
      setSet(updated);

      // Recompute the deterministic proposal from the confirmed values.
      const progressionInput = buildProgressionInput({
        set: updated,
        confirmedLoadKg: updated.loadKg,
        confirmedReps,
        targetReps: updated.targetReps,
        incrementKg: app.profile.loadIncrementKg > 0 ? app.profile.loadIncrementKg : 2.5,
        maxLoadKg: app.profile.maxLoadKg,
        priorSets,
        scope,
        comfortable: updated.comfortable,
        effort,
        effortConflicted: false,
        failedRepReported: failedRep,
      });
      const result = proposeNext(progressionInput, PROPOSAL_POLICY_V1);
      const nowProposal = nowIso();
      for (const old of proposals.filter((p) => p.state === 'PROPOSED')) {
        await saveProposal({ ...old, state: 'DISMISSED', updatedAt: nowProposal });
      }
      const fresh = storedProposalFromResult(result, { id: newId('prp'), setId: updated.id, nowIso: nowProposal });
      await saveProposal(fresh);
      const nextProposals = await listProposalsForSet(updated.id);
      setProposals(nextProposals);
      setEditProposal(null);
      setSaveNotice(`Confirmed ${confirmedReps} reps at ${formatLoadFromKg(updated.loadKg, app.profile.units)}. Suggestions updated.`);
      return updated;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the confirmation.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const decideProposal = async (
    proposal: StoredProposal,
    decision: 'ACCEPTED' | 'DISMISSED' | 'EDITED',
  ) => {
    if (!app.profile) return;
    let accepted: { loadKg: number | null; reps: number | null } | null = null;
    if (decision === 'ACCEPTED') {
      accepted = { loadKg: proposal.proposedLoadKg, reps: proposal.proposedReps };
    } else if (decision === 'EDITED') {
      if (!editProposal) return;
      const load = Number(editProposal.load.trim());
      const reps = Number(editProposal.reps.trim());
      if (!Number.isFinite(load) || load < 0 || load > 500) {
        setInputError('Accepted load must be between 0 and 500 kg.');
        return;
      }
      if (!Number.isInteger(reps) || reps < 0 || reps > 30) {
        setInputError('Accepted reps must be a whole number from 0 to 30.');
        return;
      }
      accepted = { loadKg: load, reps };
    }
    setBusy(true);
    try {
      const updated = applyProposalDecision(proposal, decision, accepted, nowIso());
      await saveProposal(updated);
      const next = await listProposalsForSet(proposal.setId);
      setProposals(next);
      setEditProposal(null);
      setInputError(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the proposal decision.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <Text style={{ color: colors.textMuted }}>Loading set…</Text>
      </Card>
    );
  }
  if (loadError || !set) {
    return (
      <Card tone="warning">
        <Text style={{ color: colors.warning }}>{loadError ?? 'Set not found.'}</Text>
        <Button title="Retry" variant="secondary" onPress={() => void reload()} />
      </Card>
    );
  }

  const unit = app.profile?.units ?? 'kg';
  const durationMs = set.endedAt
    ? Math.max(0, new Date(set.endedAt).getTime() - new Date(set.startedAt).getTime())
    : null;
  const completedReps = repList.filter((r) => !r.partial);
  const partialReps = repList.filter((r) => r.partial);
  const video = media.find((m) => m.retained && m.relativePath) ?? null;
  const videoUri = video ? mediaUriIfExists(video.relativePath) : null;
  const isDraft = set.status === 'DRAFT';
  const effortPreview =
    effortChoice === 'RPE' || effortChoice === 'RIR' ? parseEffortChoice(effortChoice, effortText) : { type: effortChoice } as Effort;

  return (
    <View style={{ gap: spacing.md }}>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm }}>
          <SectionTitle>{exerciseLabel(set.exercise)}</SectionTitle>
          <View style={{ flexDirection: 'row', gap: spacing.xs }}>
            <StatusPill label={modeLabel(set.mode)} tone="info" icon="●" />
            <StatusPill
              label={set.status}
              tone={set.status === 'COMPLETE' ? 'good' : set.status === 'INTERRUPTED' ? 'warning' : 'neutral'}
              icon={set.status === 'COMPLETE' ? '✓' : '!'}
            />
          </View>
        </View>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          {formatDateTime(set.startedAt)} · {formatDurationMs(durationMs)}
        </Text>
        <KeyValue label="Entered load" value={set.enteredLoad !== null ? `${set.enteredLoad} ${set.enteredUnit ?? unit}` : '—'} />
        <KeyValue label="Canonical load" value={formatLoadFromKg(set.loadKg, unit)} />
        <KeyValue label="Target reps" value={String(set.targetReps)} />
        <KeyValue label="Automatic estimate" value={String(set.detectedReps)} />
        <KeyValue label="Confirmed reps" value={set.confirmedReps === null ? 'Not confirmed yet' : String(set.confirmedReps)} />
        <KeyValue label="Tracking coverage" value={formatPercent(set.coverage)} />
        <KeyValue label="Effort" value={effortLabel(set.effort)} />
        <KeyValue label="Pain / discomfort reported" value={set.painReported ? 'Yes — no load suggestion' : 'No'} />
        <KeyValue label="Interrupted" value={set.interrupted ? 'Yes' : 'No'} />
        {set.analysisVersion ? <KeyValue label="Model" value={set.analysisVersion} /> : null}
        {set.reps.length > 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
            Automatic counts are estimates from side-view landmarks and can be wrong. Your confirmed count is what history and progression use.
          </Text>
        ) : (
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
            No repetitions were detected for this set. You can still enter your true rep count below.
          </Text>
        )}
      </Card>

      <Card>
        <SectionTitle>Confirm the set</SectionTitle>
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          Check the automatic estimate against what you actually performed. Corrections are stored separately from the automatic value.
        </Text>
        <Text style={styles.label}>Confirmed reps (actual)</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <Button
            title="−"
            variant="secondary"
            small
            accessibilityLabel="Decrease confirmed reps"
            onPress={() => {
              const n = validateRepCount(repsText);
              if (n !== null && n > 0) setRepsText(String(n - 1));
            }}
          />
          <TextInput
            value={repsText}
            onChangeText={setRepsText}
            keyboardType="number-pad"
            maxLength={2}
            accessibilityLabel="Confirmed reps"
            style={styles.input}
            placeholderTextColor={colors.textMuted}
          />
          <Button
            title="+"
            variant="secondary"
            small
            accessibilityLabel="Increase confirmed reps"
            onPress={() => {
              const n = validateRepCount(repsText);
              if (n !== null && n < 30) setRepsText(String(n + 1));
            }}
          />
          <Button title="Match estimate" variant="ghost" small onPress={() => setRepsText(String(set.detectedReps))} />
        </View>
        {set.confirmedReps !== null && set.confirmedReps !== set.detectedReps ? (
          <Text style={{ color: colors.warning, fontSize: typography.caption }}>
            Corrected by {set.confirmedReps - set.detectedReps > 0 ? '+' : ''}
            {set.confirmedReps - set.detectedReps} rep(s) versus the automatic estimate.
          </Text>
        ) : null}

        <Divider />
        <Text style={styles.label}>Effort (RPE / RIR)</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {(['RPE', 'RIR', 'SKIPPED', 'UNSURE'] as EffortChoice[]).map((choice) => (
            <Pressable
              key={choice}
              onPress={() => {
                setEffortChoice(choice);
                if (choice !== 'RPE' && choice !== 'RIR') setEffortText('');
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: effortChoice === choice }}
              accessibilityLabel={`Effort type ${choice}`}
              style={[
                styles.chip,
                {
                  borderColor: effortChoice === choice ? colors.accent : colors.border,
                  backgroundColor: effortChoice === choice ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Text style={{ color: colors.text, fontSize: typography.small }}>
                {effortChoice === choice ? '✓ ' : ''}
                {choice}
              </Text>
            </Pressable>
          ))}
        </View>
        {effortChoice === 'RPE' || effortChoice === 'RIR' ? (
          <TextInput
            value={effortText}
            onChangeText={setEffortText}
            keyboardType="decimal-pad"
            placeholder={effortChoice === 'RPE' ? '1–10 (e.g. 7.5)' : '0–10 (e.g. 2)'}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={`${effortChoice} value`}
            style={styles.input}
          />
        ) : null}
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Preview: {effortLabel(effortPreview)}
        </Text>

        <Divider />
        <ChoiceRow
          label="Pain or discomfort during this set?"
          options={[
            { key: 'NO', label: 'No pain' },
            { key: 'YES', label: 'Pain / discomfort' },
          ]}
          selected={pain ? 'YES' : 'NO'}
          onSelect={(key) => setPain(key === 'YES')}
        />
        {pain ? (
          <Text style={{ color: colors.warning, fontSize: typography.caption }}>
            Reporting pain blocks any load increase. Stop the exercise if pain persists and seek professional advice if concerned.
          </Text>
        ) : null}
        <ChoiceRow
          label="Did the set feel comfortable?"
          options={[
            { key: 'UNSET', label: 'Not sure' },
            { key: 'YES', label: 'Yes' },
            { key: 'NO', label: 'No' },
          ]}
          selected={comfortable}
          onSelect={(key) => setComfortable(key as 'YES' | 'NO' | 'UNSET')}
        />
        <ChoiceRow
          label="Did a rep fail or get aborted?"
          options={[
            { key: 'NO', label: 'No' },
            { key: 'YES', label: 'Yes' },
          ]}
          selected={failedRep ? 'YES' : 'NO'}
          onSelect={(key) => setFailedRep(key === 'YES')}
        />

        <Text style={styles.label}>Notes (optional)</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          placeholder="Anything you want to remember about this set"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Set notes"
          maxLength={400}
          multiline
          style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
        />

        <View style={{ marginTop: spacing.sm }}>
          <Text style={styles.label}>Suggestion scope</Text>
          <View style={{ flexDirection: 'row', gap: spacing.xs }}>
            {(['NEXT_SET', 'NEXT_SESSION'] as const).map((s) => (
              <Pressable
                key={s}
                onPress={() => setScope(s)}
                accessibilityRole="button"
                accessibilityState={{ selected: scope === s }}
                style={[
                  styles.chip,
                  {
                    borderColor: scope === s ? colors.accent : colors.border,
                    backgroundColor: scope === s ? colors.accentSoft : colors.surfaceAlt,
                  },
                ]}
              >
                <Text style={{ color: colors.text, fontSize: typography.small }}>
                  {scope === s ? '✓ ' : ''}
                  {s === 'NEXT_SET' ? 'Next set' : 'Next session'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {inputError ? <Text style={{ color: colors.danger, marginTop: spacing.xs }}>{inputError}</Text> : null}
        {saveError ? <Text style={{ color: colors.danger, marginTop: spacing.xs }}>{saveError}</Text> : null}
        {saveNotice ? <Text style={{ color: colors.accent, marginTop: spacing.xs }}>{saveNotice}</Text> : null}
        <Button
          title={isDraft ? 'Confirm and save set' : 'Save changes and recompute suggestion'}
          onPress={() => void saveConfirmation()}
          loading={busy}
          style={{ marginTop: spacing.sm }}
        />
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Progression policy {PROPOSAL_POLICY_V1.version}. Suggestions are optional and never applied automatically.
        </Text>
      </Card>

      <Card>
        <SectionTitle>Rep timeline</SectionTitle>
        {repList.length === 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            No automatic rep events were recorded. Enter the true count above.
          </Text>
        ) : (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              {repList.map((rep) => (
                <Pressable
                  key={rep.id}
                  onPress={() => setSelectedRepId(rep.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${rep.partial ? 'Partial attempt' : 'Rep'} ${rep.index + 1}${rep.reviewRequired ? ', needs review' : ''}`}
                  accessibilityState={{ selected: selectedRep?.id === rep.id }}
                  style={[
                    styles.chip,
                    {
                      borderColor: selectedRep?.id === rep.id ? colors.accent : rep.partial ? colors.warning : colors.border,
                      backgroundColor: selectedRep?.id === rep.id ? colors.accentSoft : colors.surfaceAlt,
                    },
                  ]}
                >
                  <Text style={{ color: colors.text, fontSize: typography.small }}>
                    {selectedRep?.id === rep.id ? '✓ ' : ''}
                    {rep.partial ? 'Partial' : `Rep ${rep.index + 1}`}
                    {rep.reviewRequired ? ' !' : ''}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
              {completedReps.length} completed, {partialReps.length} partial attempt(s). Marked “!” reps need your review.
            </Text>
            {selectedRep ? <RepDetails rep={selectedRep} /> : null}
          </>
        )}
      </Card>

      <Card>
        <SectionTitle>Observations</SectionTitle>
        {set.observations.length === 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            No movement observations were recorded for this set. Nothing is inferred about technique when there is no evidence.
          </Text>
        ) : (
          set.observations.map((obs) => (
            <View key={obs.id} style={styles.obs}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' }}>
                <StatusPill
                  label={observationStateLabel(obs.state as ObservationState)}
                  tone={observationStateTone(obs.state as ObservationState)}
                  icon={obs.state === 'OBSERVED' ? '●' : obs.state === 'LIMITED' ? '!' : '–'}
                />
                <Text style={{ color: colors.text, fontWeight: '700' }}>{observationLabel(obs.code)}</Text>
              </View>
              <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
                {timestampRange(obs.startMs, obs.endMs)} · coverage {formatPercent(obs.coverage)}
              </Text>
              <Text style={{ color: colors.text, fontSize: typography.small }}>{obs.explanation}</Text>
            </View>
          ))
        )}
      </Card>

      <Card>
        <SectionTitle>Video</SectionTitle>
        {video && videoUri ? (
          <>
            <MediaPlayer uri={videoUri} />
            <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
              Private clip · {formatDurationMs(video.durationMs)} · {video.mime} · sync status {video.syncStatus}
            </Text>
            <ChoiceRow
              label="Skeleton overlay on playback"
              options={[
                { key: 'OFF', label: 'Off' },
                { key: 'ON', label: 'On' },
              ]}
              selected={skeletonOn ? 'ON' : 'OFF'}
              onSelect={(key) => setSkeletonOn(key === 'ON')}
            />
            {skeletonOn ? (
              <Text style={{ color: colors.warning, fontSize: typography.caption }}>
                Skeleton overlay is only drawn during live capture in this prototype; saved clips do not store landmark frames. Playback is shown without a skeleton rather than drawing an invented one.
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            No retained video for this set. Video recording is off unless enabled before the set, and imported clips are kept only when retention is chosen.
          </Text>
        )}
      </Card>

      <Card>
        <SectionTitle>Progression suggestion</SectionTitle>
        {latestProposed ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' }}>
              <StatusPill label={latestProposed.reasonCode} tone={decisionTone(latestProposed.reasonCode)} icon="→" />
              <StatusPill label={latestProposed.scope === 'NEXT_SET' ? 'Next set' : 'Next session'} tone="neutral" />
            </View>
            <Text style={{ color: colors.text, fontSize: typography.body }}>{latestProposed.explanation}</Text>
            <KeyValue
              label="Suggested load"
              value={latestProposed.proposedLoadKg !== null ? formatLoadFromKg(latestProposed.proposedLoadKg, unit) : 'None'}
            />
            <KeyValue label="Suggested reps" value={latestProposed.proposedReps !== null ? String(latestProposed.proposedReps) : 'None'} />
            <KeyValue label="Policy" value={latestProposed.policyVersion} />
            {editProposal ? (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.label}>Your chosen load (kg)</Text>
                <TextInput
                  value={editProposal.load}
                  onChangeText={(v) => setEditProposal({ ...editProposal, load: v })}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Accepted load in kilograms"
                  style={styles.input}
                />
                <Text style={styles.label}>Your chosen reps</Text>
                <TextInput
                  value={editProposal.reps}
                  onChangeText={(v) => setEditProposal({ ...editProposal, reps: v })}
                  keyboardType="number-pad"
                  accessibilityLabel="Accepted reps"
                  style={styles.input}
                />
                <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
                  <Button title="Save my values" onPress={() => void decideProposal(latestProposed, 'EDITED')} loading={busy} />
                  <Button title="Cancel edit" variant="ghost" onPress={() => setEditProposal(null)} />
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
                <Button title="Accept suggestion" onPress={() => void decideProposal(latestProposed, 'ACCEPTED')} loading={busy} />
                <Button
                  title="Edit values"
                  variant="secondary"
                  onPress={() =>
                    setEditProposal({
                      load: latestProposed.proposedLoadKg !== null ? String(latestProposed.proposedLoadKg) : String(set.loadKg),
                      reps: latestProposed.proposedReps !== null ? String(latestProposed.proposedReps) : String(set.targetReps),
                    })
                  }
                />
                <Button title="Dismiss" variant="ghost" onPress={() => void decideProposal(latestProposed, 'DISMISSED')} />
              </View>
            )}
          </>
        ) : (
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            No open suggestion. Confirm the set above to compute the deterministic progression suggestion.
          </Text>
        )}
        {proposals.some((p) => p.state !== 'PROPOSED') ? (
          <View style={{ marginTop: spacing.sm, gap: 4 }}>
            <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>Past decisions for this set</Text>
            {proposals
              .filter((p) => p.state !== 'PROPOSED')
              .map((p) => (
                <Text key={p.id} style={{ color: colors.textMuted, fontSize: typography.caption }}>
                  {p.state}
                  {p.acceptedLoadKg !== null ? ` → ${formatLoadFromKg(p.acceptedLoadKg, unit)}` : ''}
                  {p.acceptedReps !== null ? ` × ${p.acceptedReps}` : ''} · {p.reasonCode}
                </Text>
              ))}
          </View>
        ) : null}
      </Card>

      {set.confirmedReps !== null ? (
        <CoachPanel set={set} proposal={latestProposed} recentWorkSets={priorSets} />
      ) : (
        <Card>
          <SectionTitle>Ask the coach</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
            Confirm the set first so the coach has your confirmed load, reps and effort to answer from.
          </Text>
        </Card>
      )}
    </View>
  );
}

function ChoiceRow({
  label,
  options,
  selected,
  onSelect,
}: {
  label: string;
  options: Array<{ key: string; label: string }>;
  selected: string;
  onSelect: (key: string) => void;
}) {
  return (
    <View style={{ marginTop: spacing.sm }}>
      <Text style={styles.label}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        {options.map((option) => {
          const active = option.key === selected;
          return (
            <Pressable
              key={option.key}
              onPress={() => onSelect(option.key)}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${option.label}`}
              accessibilityState={{ selected: active }}
              style={[
                styles.chip,
                {
                  borderColor: active ? colors.accent : colors.border,
                  backgroundColor: active ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Text style={{ color: colors.text, fontSize: typography.small }}>
                {active ? '✓ ' : ''}
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function RepDetails({ rep }: { rep: RepEvent }) {
  const phases = repPhaseRows(rep);
  const metrics = repMetricRows(rep);
  return (
    <View style={{ marginTop: spacing.sm, gap: spacing.xs }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>
        {rep.partial ? `Partial attempt ${rep.index + 1}` : `Rep ${rep.index + 1}`}
      </Text>
      <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
        Start {Math.round(rep.startMs)} ms · completion {Math.round(rep.completionMs)} ms
        {rep.endMs !== undefined ? ` · end ${Math.round(rep.endMs)} ms` : ''}
      </Text>
      {rep.partial ? (
        <StatusPill label="Partial movement — not counted automatically" tone="warning" icon="!" />
      ) : null}
      {rep.reviewRequired ? <StatusPill label="Needs review (possible gap/ambiguity)" tone="warning" icon="!" /> : null}
      <Text style={styles.label}>Phase durations</Text>
      {phases.length === 0 ? (
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>No phase durations recorded.</Text>
      ) : (
        phases.map((p) => <KeyValue key={p.key} label={p.label} value={formatDurationMs(p.ms)} />)
      )}
      <Text style={styles.label}>Metrics</Text>
      {metrics.length === 0 ? (
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>No metrics recorded for this rep.</Text>
      ) : (
        metrics.map((m) => (
          <KeyValue
            key={m.key}
            label={m.label}
            value={m.value === null ? 'Unavailable' : formatMetricValue(m.key, m.value)}
          />
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    color: colors.textMuted,
    fontSize: typography.small,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    color: colors.text,
    backgroundColor: colors.bgElevated,
    fontSize: typography.body,
  },
  chip: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 40,
    justifyContent: 'center',
  },
  obs: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 4,
    marginTop: spacing.sm,
    backgroundColor: colors.bgElevated,
  },
});
