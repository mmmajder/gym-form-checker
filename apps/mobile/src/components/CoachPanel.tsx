import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { CoachResponse } from '@asc/contracts';
import { coachRequestSchema } from '@asc/contracts';
import { useApp } from '@/providers/AppProviders';
import {
  addCoachMessage,
  buildCoachContext,
  getDeviceId,
  listCoachMessages,
  newId,
  nowIso,
  type StoredCoachMessage,
  type StoredProposal,
  type StoredSet,
} from '@/db/repository';
import { answerLocally } from '@/services/localCoach';
import { Banner, Button, Card } from './ui';
import { colors, radius, spacing, typography } from '@/theme/tokens';

const QUICK_QUESTIONS = [
  'What did you observe?',
  'How many reps?',
  'Why was this load suggested?',
  'What should I focus on next time?',
];

export function CoachPanel({
  set,
  proposal,
  recentWorkSets,
}: {
  set: StoredSet;
  proposal: StoredProposal | null;
  recentWorkSets: StoredSet[];
}) {
  const app = useApp();
  const [messages, setMessages] = useState<StoredCoachMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastProvider, setLastProvider] = useState<'local' | 'llm'>('local');

  useEffect(() => {
    let mounted = true;
    listCoachMessages(set.id).then((rows) => {
      if (mounted) setMessages(rows);
    });
    return () => {
      mounted = false;
    };
  }, [set.id, set.revision]);

  const context = useMemo(() => buildCoachContext(set, proposal, recentWorkSets), [set, proposal, recentWorkSets]);

  const ask = async (rawQuestion: string) => {
    const text = rawQuestion.trim();
    if (text.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const requestId = newId('cor');
    const parsed = coachRequestSchema.safeParse({
      requestId,
      question: text.slice(0, 500),
      context,
      consent: true,
    });
    if (!parsed.success) {
      setBusy(false);
      setError('That question could not be sent. Keep it under 500 characters.');
      return;
    }
    try {
      const userMessage: StoredCoachMessage = {
        id: newId('msg'),
        setId: set.id,
        role: 'user',
        content: text.slice(0, 500),
        provider: null,
        observationIds: [],
        limitation: null,
        createdAt: nowIso(),
      };
      await addCoachMessage(userMessage);
      let response: CoachResponse;
      if (app.coach.kind === 'llm') {
        response = await app.coach.ask(parsed.data);
      } else {
        response = answerLocally(parsed.data);
      }
      const assistantMessage: StoredCoachMessage = {
        id: newId('msg'),
        setId: set.id,
        role: 'assistant',
        content: response.answer,
        provider: response.provider,
        observationIds: response.observationIds,
        limitation: response.limitation ?? null,
        createdAt: nowIso(),
      };
      await addCoachMessage(assistantMessage);
      setLastProvider(response.provider);
      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The coach could not answer. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const isLlm = app.coach.kind === 'llm';
  return (
    <Card>
      <Text style={{ color: colors.text, fontSize: typography.heading, fontWeight: '700' }}>Ask the coach</Text>
      <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
        {isLlm
          ? 'Optional AI mode: only the minimized set summary (exercise, confirmed load/reps, effort, coverage, observation texts and recent work sets) is sent to your local backend. No video, landmarks or audio is sent.'
          : 'Offline deterministic coach. Answers use only the confirmed set summary shown on this screen.'}
      </Text>
      {isLlm && app.profile?.aiConsent ? null : (
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          {isLlm
            ? 'AI consent is not enabled in Settings, so an offline answer is shown.'
            : 'No external AI provider is used for these answers.'}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs }}>
        {QUICK_QUESTIONS.map((q) => (
          <Pressable
            key={q}
            onPress={() => void ask(q)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={`Ask: ${q}`}
            style={{
              borderWidth: 1,
              borderColor: colors.borderStrong,
              borderRadius: radius.pill,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm,
            }}
          >
            <Text style={{ color: colors.text, fontSize: typography.small }}>{q}</Text>
          </Pressable>
        ))}
      </View>
      {messages.length > 0 ? (
        <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
          {messages.map((m) => (
            <View
              key={m.id}
              style={{
                backgroundColor: m.role === 'user' ? colors.surfaceAlt : colors.bgElevated,
                borderRadius: radius.md,
                padding: spacing.md,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Text style={{ color: colors.textMuted, fontSize: typography.caption, marginBottom: 4 }}>
                {m.role === 'user' ? 'You' : m.provider === 'llm' ? 'AI coach (optional provider)' : 'Offline coach'}
              </Text>
              <Text style={{ color: colors.text, fontSize: typography.small }}>{m.content}</Text>
              {m.limitation ? (
                <Text style={{ color: colors.textMuted, fontSize: typography.caption, marginTop: spacing.xs }}>
                  {m.limitation}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        <Text style={{ color: colors.textMuted, fontSize: typography.small }}>
          No questions yet for this set.
        </Text>
      )}
      {error ? <Banner title="Coach unavailable" message={error} tone="warning" /> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', marginTop: spacing.xs }}>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          placeholder="Ask about this set"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Question for the coach"
          maxLength={500}
          style={{
            flex: 1,
            minHeight: 48,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
            color: colors.text,
            backgroundColor: colors.bgElevated,
          }}
        />
        <Button title="Ask" onPress={() => void ask(question)} loading={busy} disabled={question.trim().length === 0} />
      </View>
      <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
        Last answer provider: {lastProvider === 'llm' ? 'optional remote AI' : 'offline deterministic coach'}. Not medical advice.
      </Text>
    </Card>
  );
}

// Keep device id import referenced so coach message provenance can be tied to a device later if needed.
export async function coachDeviceTag(): Promise<string> {
  return getDeviceId();
}
