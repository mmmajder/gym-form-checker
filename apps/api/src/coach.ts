import {
  EXERCISE_LABELS,
  type CoachContext,
  type CoachRequest,
  type CoachResponse,
} from '@asc/contracts';
import type { ApiConfig } from './config';
import { HttpError } from './errors';

function formatLoad(kg: number): string {
  const rounded = Math.round(kg * 100) / 100;
  return `${rounded} kg`;
}

function effortText(context: CoachContext): string {
  if (!context.effort) return 'no effort rating recorded';
  switch (context.effort.type) {
    case 'RPE':
      return `RPE ${context.effort.value}`;
    case 'RIR':
      return `RIR ${context.effort.value}`;
    case 'SKIPPED':
      return 'effort skipped';
    case 'UNSURE':
      return 'effort uncertain';
  }
}

const PAIN_PATTERN = /\b(pain|hurts?|hurt|injur\w*|sharp|numb\w*|tingl\w*|dizzy|chest pain)\b/i;

/**
 * Deterministic local coach. Answers only from the minimized set context the
 * client sends; never invents facts and never changes a load decision.
 */
export function localCoachAnswer(request: CoachRequest): CoachResponse {
  const { context, question } = request;
  const exercise = EXERCISE_LABELS[context.exercise];
  const observationIds = context.observations.map((o) => o.id);
  const observationText =
    context.observations.length === 0
      ? 'No form observations were recorded for this set.'
      : `Recorded observations: ${context.observations
          .map((o) => `${o.code} (${o.explanation} Coverage ${Math.round(o.coverage * 100)}%.)`)
          .join(' ')}`;
  const progressionText = context.progression
    ? `Load suggestion (${context.progression.reasonCode}, policy v1): ${context.progression.explanation}`
    : 'No load suggestion is attached to this set.';
  const factual = `For this ${exercise} set you logged ${formatLoad(context.loadKg)} for a target of ${context.targetReps} reps, confirmed ${context.confirmedReps} reps, reported ${effortText(context)}, and tracking coverage was ${Math.round(context.coverage * 100)}%.`;
  const limitation =
    'This is a prototype coach. It does not assess safety, injury risk, or exercise technique quality and cannot replace a qualified professional.';

  if (PAIN_PATTERN.test(question)) {
    return {
      answer: `You mentioned pain or a concerning symptom. This app cannot assess that. Stop the exercise and seek advice from an appropriate health professional; if symptoms are severe or acute, seek urgent local medical help. ${factual} ${progressionText}`,
      observationIds,
      limitation,
      provider: 'local',
      requestId: request.requestId,
    };
  }

  let answer: string;
  if (/next load|next session|increase|progression|heavier|add weight|reduce|decrease/i.test(question)) {
    answer = `${progressionText} ${factual}`;
  } else if (/effort|rpe|rir|hard was|difficult/i.test(question)) {
    answer = `${factual} ${progressionText}`;
  } else if (/form|observation|what did you see|notice|count|reps/i.test(question)) {
    answer = `${factual} ${observationText} ${progressionText}`;
  } else {
    answer = `${factual} ${observationText} ${progressionText}`;
  }
  return {
    answer: answer.slice(0, 1200),
    observationIds,
    limitation,
    followUp: 'Ask about this set\u2019s effort, reps, observations, or load suggestion.',
    provider: 'local',
    requestId: request.requestId,
  };
}

const SYSTEM_PROMPT = `You are the rest-time coach inside an AI Strength Coach prototype.
Use ONLY the set facts provided in JSON. Do not invent facts, do not diagnose or assess safety, and never claim a movement is safe or unsafe.
Do not change workout state and do not decide or invent load/rep changes; if discussing load, repeat the provided progression suggestion verbatim and say it is a suggestion for the user to accept, edit, or dismiss.
If the user mentions pain, injury, or worrying symptoms, tell them to stop and seek advice from an appropriate health professional (urgent help if severe).
Explain observations neutrally; do not mention being an AI model, and do not output markdown lists longer than 1200 characters. Answer in plain text.`;

export type FetchLike = typeof fetch;

export async function llmCoachAnswer(
  request: CoachRequest,
  config: ApiConfig,
  fetchImpl: FetchLike = fetch,
): Promise<CoachResponse> {
  if (!config.llmApiKey) {
    throw new HttpError(503, 'LLM_NOT_CONFIGURED', 'Online coaching is not configured on this server.', false);
  }
  const body = JSON.stringify({
    model: config.llmModel,
    temperature: 0.2,
    max_tokens: 350,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: JSON.stringify({
          question: request.question,
          setFacts: {
            exercise: request.context.exercise,
            loadKg: request.context.loadKg,
            targetReps: request.context.targetReps,
            confirmedReps: request.context.confirmedReps,
            effort: request.context.effort,
            coverage: request.context.coverage,
            observations: request.context.observations,
            progression: request.context.progression,
            recentWorkSets: request.context.recentWorkSets,
          },
        }),
      },
    ],
  });

  // One bounded retry on transient failure; overall timeout ~12 s per attempt cap.
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(config.coachTimeoutMs, 12_000));
    try {
      const res = await fetchImpl(`${config.llmBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.llmApiKey}`,
        },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        const transient = res.status === 429 || res.status >= 500;
        lastError = new Error(`Provider HTTP ${res.status}`);
        if (transient && attempt === 0) continue;
        throw new HttpError(
          transient ? 502 : 400,
          transient ? 'COACH_PROVIDER_UNAVAILABLE' : 'COACH_PROVIDER_REJECTED',
          'The online coach is temporarily unavailable. A local answer is available.',
          transient,
        );
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const text = json.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || text.trim().length === 0) {
        lastError = new Error('Provider returned an empty answer');
        if (attempt === 0) continue;
        break;
      }
      return {
        answer: text.trim().slice(0, 1200),
        observationIds: request.context.observations.map((o) => o.id),
        limitation: 'Online answer generated from the minimized set facts above; verify anything important.',
        provider: 'llm',
        requestId: request.requestId,
      };
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof HttpError) throw error;
      lastError = error;
    }
  }
  void lastError;
  throw new HttpError(
    502,
    'COACH_PROVIDER_UNAVAILABLE',
    'The online coach did not answer in time. A local answer is available.',
    true,
  );
}
