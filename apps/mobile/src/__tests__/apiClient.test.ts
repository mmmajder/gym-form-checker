import {
  ApiClient,
  ApiClientError,
  createApiClient,
  describeApiError,
  normalizeBaseUrl,
} from '@/services/apiClient';
import { coachResponseSchema, healthResponseSchema } from '@asc/contracts';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const healthBody = {
  status: 'ok' as const,
  apiVersion: 'v1',
  schemaVersion: 1,
  capabilities: { coach: 'local', sync: false, tts: true, stt: false },
  modelVersion: 'pose_landmarker_lite/float16/1+sha256:59929e1d1ee9',
  rulesVersion: 'rules-v1',
};

describe('normalizeBaseUrl', () => {
  it('accepts origin-only http(s) URLs and defaults scheme to http', () => {
    expect(normalizeBaseUrl('http://192.168.1.20:4000')).toEqual({ ok: true, url: 'http://192.168.1.20:4000' });
    expect(normalizeBaseUrl('192.168.1.20:4000')).toEqual({ ok: true, url: 'http://192.168.1.20:4000' });
    expect(normalizeBaseUrl('http://127.0.0.1:4000/')).toEqual({ ok: true, url: 'http://127.0.0.1:4000' });
    expect(normalizeBaseUrl('https://coach.local')).toEqual({ ok: true, url: 'https://coach.local' });
  });

  it('rejects empty, non-http, pathful or query URLs', () => {
    expect(normalizeBaseUrl('').ok).toBe(false);
    expect(normalizeBaseUrl('ftp://host').ok).toBe(false);
    expect(normalizeBaseUrl('http://host/api').ok).toBe(false);
    expect(normalizeBaseUrl('http://host/?x=1').ok).toBe(false);
    expect(normalizeBaseUrl('not a url').ok).toBe(false);
  });
});

describe('ApiClient', () => {
  it('fetches /health without auth', async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:4000/',
      token: 'tok',
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return jsonResponse(healthBody);
      },
    });
    const health = await client.health();
    expect(healthResponseSchema.safeParse(health).success).toBe(true);
    expect(health.status).toBe('ok');
    expect(seen[0]!.url).toBe('http://127.0.0.1:4000/health');
    expect((seen[0]!.init?.headers as Record<string, string>)?.authorization).toBeUndefined();
  });

  it('sends Bearer auth and validates coach responses', async () => {
    let authHeader: unknown;
    let body: unknown;
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:4000',
      token: 'secret-token',
      fetchImpl: async (_url, init) => {
        authHeader = (init?.headers as Record<string, string>)?.authorization;
        body = JSON.parse(String(init?.body));
        return jsonResponse({
          requestId: 'req_1',
          answer: 'Keep the load steady.',
          observationIds: ['obs_1'],
          limitation: 'Offline prototype coach. Not medical advice.',
          provider: 'local',
        });
      },
    });
    const res = await client.coach({
      requestId: 'req_1',
      question: 'What next?',
      context: {
        exercise: 'BACK_SQUAT',
        loadKg: 60,
        targetReps: 8,
        confirmedReps: 8,
        effort: { type: 'RPE', value: 7 },
        coverage: 0.9,
        observations: [],
        progression: null,
        recentWorkSets: [],
      },
      consent: true,
    });
    expect(authHeader).toBe('Bearer secret-token');
    expect((body as { question: string }).question).toBe('What next?');
    expect(coachResponseSchema.parse(res).answer).toContain('Keep the load');
  });

  it('requires backend URL and token for /v1 endpoints', async () => {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:4000', token: '' });
    await expect(client.changes('0')).rejects.toMatchObject({ code: 'NOT_CONFIGURED', retryable: false });
  });

  it('surfaces the API error envelope with code, retryable and requestId', async () => {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:4000',
      token: 'tok',
      fetchImpl: async () =>
        jsonResponse(
          { code: 'UNAUTHORIZED', message: 'Pairing token is missing or invalid.', retryable: false, requestId: 'req_srv' },
          401,
        ),
    });
    await expect(client.changes('0')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
      retryable: false,
      requestId: 'req_srv',
    });
  });

  it('maps malformed successful bodies to INVALID_RESPONSE', async () => {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:4000',
      token: 'tok',
      fetchImpl: async () => jsonResponse({ nope: true }),
    });
    await expect(client.coach({} as never)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', retryable: true });
  });

  it('maps network failures to retryable client errors with an abort signal attached', async () => {
    let sawSignal = false;
    const failing = new ApiClient({
      baseUrl: 'http://127.0.0.1:4000',
      token: 'tok',
      fetchImpl: async (_url, init) => {
        sawSignal = init?.signal instanceof AbortSignal;
        throw new TypeError('Network request failed');
      },
    });
    await expect(failing.changes('0')).rejects.toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
    expect(sawSignal).toBe(true);
  });

  it('maps an aborted request to a retryable TIMEOUT error', async () => {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:4000',
      token: 'tok',
      fetchImpl: async (_url, init) => {
        // Simulate the platform fetch rejecting when the client aborts a slow request.
        init?.signal?.dispatchEvent(new Event('abort'));
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      },
    });
    await expect(client.changes('0')).rejects.toMatchObject({ code: 'TIMEOUT', retryable: true });
  });

  it('sends STT clips and returns the transcript', async () => {
    let received: unknown;
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:4000',
      token: 'tok',
      fetchImpl: async (url, init) => {
        expect(url).toBe('http://127.0.0.1:4000/v1/voice/stt');
        received = JSON.parse(String(init?.body));
        return jsonResponse({ text: 'three reps' });
      },
    });
    await expect(client.stt('QUJD', 'audio/m4a')).resolves.toBe('three reps');
    expect(received).toEqual({ mime: 'audio/m4a', audioBase64: 'QUJD' });
  });

  it('describes errors for the UI without leaking tokens or internals', () => {
    const err = new ApiClientError({
      code: 'SYNC_DISABLED',
      message: 'Sync disabled',
      retryable: false,
      requestId: 'r',
    });
    expect(describeApiError(err)).toMatch(/SYNC_ENABLED=true/);
    expect(describeApiError(new Error('plain'))).toBe('plain');
    expect(describeApiError('weird')).toBe('An unexpected error occurred.');
  });
});
