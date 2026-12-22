import { coachRequestSchema, type CoachRequest } from '@asc/contracts';
import { answerLocally, LOCAL_COACH_LIMITATION } from '@/services/localCoach';
import { createCoachProvider } from '@/providers/coach';
import { ApiClientError, type ApiClient } from '@/services/apiClient';

const baseContext = {
  exercise: 'BACK_SQUAT' as const,
  loadKg: 60,
  targetReps: 8,
  confirmedReps: 6,
  effort: { type: 'RPE' as const, value: 8 },
  coverage: 0.9,
  observations: [
    {
      id: 'obs_1',
      code: 'KNEE_TRACKING',
      explanation: 'Knee tracked slightly inward on the ascent.',
      coverage: 0.8,
    },
  ],
  progression: {
    reasonCode: 'KEEP_LOAD',
    explanation: 'Keep the load; you completed 6 of 8 target reps.',
    proposedLoadKg: null,
    proposedReps: null,
  },
  recentWorkSets: [],
};

function request(question: string): CoachRequest {
  return coachRequestSchema.parse({
    requestId: 'req_test',
    question,
    context: baseContext,
    consent: true,
  });
}

describe('offline deterministic coach', () => {
  it('always returns a local provider answer with the limitation text', () => {
    const res = answerLocally(request('What did you observe?'));
    expect(res.provider).toBe('local');
    expect(res.limitation).toBe(LOCAL_COACH_LIMITATION);
    expect(res.requestId).toBe('req_test');
    expect(res.observationIds).toContain('obs_1');
    expect(res.answer).toContain('Knee tracked slightly inward');
  });

  it('answers pain or discomfort with an immediate stop message and no load suggestion', () => {
    const res = answerLocally(request('I felt a sharp pain in my knee during the set'));
    expect(res.answer.toLowerCase()).toContain('stop');
    expect(res.answer.toLowerCase()).toContain('health professional');
    expect(res.answer).not.toMatch(/suggested load/i);
    expect(res.limitation).toBe(LOCAL_COACH_LIMITATION);
  });

  it('answers rep count questions from confirmed values only', () => {
    const res = answerLocally(request('How many reps did I do?'));
    expect(res.answer).toContain('6');
    expect(res.answer).toContain('8');
    expect(res.answer).toContain('90%');
  });

  it('explains progression without inventing a load', () => {
    const res = answerLocally(request('Why was this load suggested?'));
    expect(res.answer).toContain('KEEP_LOAD');
    expect(res.answer.toLowerCase()).toContain('keep the load');
  });

  it('is deterministic for identical requests', () => {
    const a = answerLocally(request('What should I focus on next time?'));
    const b = answerLocally(request('What should I focus on next time?'));
    expect(a).toEqual(b);
  });

  it('never claims observations when none were recorded', () => {
    const req = coachRequestSchema.parse({
      requestId: 'req_empty',
      question: 'What did you observe?',
      context: { ...baseContext, observations: [], progression: null, confirmedReps: 0, coverage: 0 },
      consent: true,
    });
    const res = answerLocally(req);
    expect(res.answer.toLowerCase()).toContain('no movement observations');
    expect(res.answer.toLowerCase()).not.toContain('knee tracked');
  });

  it('rejects malformed requests at the contract boundary', () => {
    const parsed = coachRequestSchema.safeParse({
      requestId: 'x',
      question: '',
      context: baseContext,
      consent: true,
    });
    expect(parsed.success).toBe(false);
  });
});

describe('coach provider fallback', () => {
  const req = request('What did you observe?');

  it('stays local unless llm is selected with consent, sync and client', async () => {
    const provider = createCoachProvider({ kind: 'llm', apiClient: null, aiConsent: false, syncEnabled: false });
    expect(provider.kind).toBe('local');
    const res = await provider.ask(req);
    expect(res.provider).toBe('local');
  });

  it('returns the remote answer when the optional LLM client succeeds', async () => {
    const fakeClient = {
      coach: async () => ({
        answer: 'Remote answer',
        observationIds: [],
        limitation: 'Optional AI-generated explanation. Not medical advice.',
        provider: 'llm' as const,
        requestId: 'req_test',
      }),
    } as unknown as ApiClient;
    const provider = createCoachProvider({ kind: 'llm', apiClient: fakeClient, aiConsent: true, syncEnabled: true });
    expect(provider.kind).toBe('llm');
    const res = await provider.ask(req);
    expect(res.provider).toBe('llm');
    expect(res.answer).toBe('Remote answer');
  });

  it('immediately falls back to the local answer with a limitation prefix on failure', async () => {
    const fakeClient = {
      coach: async () => {
        throw new ApiClientError({ code: 'TIMEOUT', message: 'The local backend did not respond in time.', retryable: true, requestId: 'client' });
      },
    } as unknown as ApiClient;
    const provider = createCoachProvider({ kind: 'llm', apiClient: fakeClient, aiConsent: true, syncEnabled: true });
    const res = await provider.ask(req);
    expect(res.provider).toBe('local');
    expect(res.limitation).toContain('Remote coach unavailable');
    expect(res.limitation).toContain(LOCAL_COACH_LIMITATION);
    expect(res.answer).toContain('Knee tracked slightly inward');
  });
});
