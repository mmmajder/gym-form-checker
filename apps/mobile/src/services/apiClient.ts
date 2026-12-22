import { z } from 'zod';
import {
  apiErrorSchema,
  coachResponseSchema,
  healthResponseSchema,
  syncBatchResponseSchema,
  type CoachRequest,
  type CoachResponse,
  type HealthResponse,
  type MediaMeta,
  type SyncBatchRequest,
  type SyncBatchResponse,
} from '@asc/contracts';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const sttResponseSchema = z.object({ text: z.string().min(1).max(500) });
const uploadResponseSchema = z.object({ id: z.string(), stored: z.literal(true) }).passthrough();
const changesResponseSchema = z.object({
  changes: z.array(z.unknown()),
  cursor: z.string(),
  hasMore: z.boolean(),
});
export type SyncChangesResponse = z.infer<typeof changesResponseSchema>;

export type ApiClientConfig = {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

export type ApiErrorCode =
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'NOT_CONFIGURED'
  | 'INVALID_RESPONSE'
  | string;

export class ApiClientError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly requestId: string;

  constructor(input: {
    code: ApiErrorCode;
    message: string;
    retryable: boolean;
    requestId: string;
    status?: number | null;
  }) {
    super(input.message);
    this.name = 'ApiClientError';
    this.code = input.code;
    this.retryable = input.retryable;
    this.requestId = input.requestId;
    this.status = input.status ?? null;
  }
}

export type NormalizedBaseUrl = { ok: true; url: string } | { ok: false; error: string };

/**
 * Normalizes a user-entered local backend URL. Only http(s) URLs are accepted;
 * missing schemes default to http for LAN development. Trailing slashes and
 * paths are rejected to avoid silently sending requests somewhere unexpected.
 */
export function normalizeBaseUrl(raw: string): NormalizedBaseUrl {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, error: 'Enter the backend URL, for example http://192.168.1.20:4000' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'That does not look like a valid URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// or https:// URLs are supported.' };
  }
  if (!parsed.hostname) return { ok: false, error: 'The URL is missing a host.' };
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return { ok: false, error: 'Use the server origin only, without a path.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'Remove query strings or fragments from the URL.' };
  }
  return { ok: true, url: `${parsed.protocol}//${parsed.host}` };
}

function friendlyNetworkMessage(baseUrl: string): string {
  let host = baseUrl;
  try {
    host = new URL(baseUrl).host;
  } catch {
    /* keep raw */
  }
  return `Could not reach the local backend at ${host}. Check that the server is running, the phone is on the same network, and the URL/token are correct.`;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  const headerRequestId = res.headers.get('x-request-id') ?? '';
  let bodyText = '';
  try {
    bodyText = await res.text();
  } catch {
    /* ignore */
  }
  if (bodyText) {
    try {
      const parsed = apiErrorSchema.safeParse(JSON.parse(bodyText));
      if (parsed.success) {
        return new ApiClientError({
          code: parsed.data.code,
          message: parsed.data.message,
          retryable: parsed.data.retryable,
          requestId: parsed.data.requestId || headerRequestId || 'unknown',
          status: res.status,
        });
      }
    } catch {
      /* not JSON */
    }
  }
  return new ApiClientError({
    code: `HTTP_${res.status}`,
    message: `The backend returned HTTP ${res.status}.`,
    retryable: res.status >= 500 || res.status === 429,
    requestId: headerRequestId || 'unknown',
    status: res.status,
  });
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.token = config.token.trim();
    this.timeoutMs = config.timeoutMs ?? 12_000;
    this.fetchImpl = config.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      ...extra,
    };
  }

  private async requestJson<T>(
    path: string,
    init: RequestInit,
    schema: z.ZodType<T>,
    options: { auth?: boolean; timeoutMs?: number; allowMissingConfig?: boolean } = {},
  ): Promise<T> {
    const auth = options.auth !== false;
    if (auth && (!this.baseUrl || !this.token)) {
      throw new ApiClientError({
        code: 'NOT_CONFIGURED',
        message: 'Add the local backend URL and pairing token in Settings first.',
        retryable: false,
        requestId: 'client',
      });
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          ...(auth ? this.authHeaders() : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: controller.signal,
      });
      if (!res.ok) throw await parseErrorResponse(res);
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        throw new ApiClientError({
          code: 'INVALID_RESPONSE',
          message: 'The backend response was not valid JSON.',
          retryable: true,
          requestId: res.headers.get('x-request-id') ?? 'unknown',
          status: res.status,
        });
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) {
        throw new ApiClientError({
          code: 'INVALID_RESPONSE',
          message: 'The backend response did not match the expected contract.',
          retryable: true,
          requestId: res.headers.get('x-request-id') ?? 'unknown',
          status: res.status,
        });
      }
      return parsed.data;
    } catch (error) {
      if (error instanceof ApiClientError) throw error;
      const name = (error as { name?: string } | null)?.name;
      if (name === 'AbortError') {
        throw new ApiClientError({
          code: 'TIMEOUT',
          message: 'The local backend did not respond in time.',
          retryable: true,
          requestId: 'client',
        });
      }
      throw new ApiClientError({
        code: 'NETWORK_ERROR',
        message: friendlyNetworkMessage(this.baseUrl),
        retryable: true,
        requestId: 'client',
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  health(): Promise<HealthResponse> {
    return this.requestJson('/health', { method: 'GET' }, healthResponseSchema, { auth: false, timeoutMs: 6000 });
  }

  coach(request: CoachRequest): Promise<CoachResponse> {
    return this.requestJson(
      '/v1/coach',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      },
      coachResponseSchema,
      { timeoutMs: 12_000 },
    );
  }

  syncBatch(request: SyncBatchRequest): Promise<SyncBatchResponse> {
    return this.requestJson(
      '/v1/sync/batch',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      },
      syncBatchResponseSchema,
      { timeoutMs: 20_000 },
    );
  }

  changes(cursor: string): Promise<SyncChangesResponse> {
    return this.requestJson(
      `/v1/sync/changes?cursor=${encodeURIComponent(cursor)}`,
      { method: 'GET' },
      changesResponseSchema,
      { timeoutMs: 20_000 },
    );
  }

  async uploadMedia(id: string, meta: MediaMeta, filePath: string): Promise<void> {
    if (!this.baseUrl || !this.token) {
      throw new ApiClientError({
        code: 'NOT_CONFIGURED',
        message: 'Add the local backend URL and pairing token in Settings first.',
        retryable: false,
        requestId: 'client',
      });
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);
    try {
      const form = new FormData();
      form.append('setId', meta.setId);
      form.append('mime', meta.mime);
      form.append('byteSize', String(meta.byteSize));
      form.append('durationMs', String(meta.durationMs));
      form.append('sha256', meta.sha256);
      form.append('file', {
        uri: filePath.startsWith('file://') ? filePath : `file://${filePath}`,
        name: `${id}.${meta.mime === 'video/quicktime' ? 'mov' : 'mp4'}`,
        type: meta.mime,
      } as unknown as Blob);
      const res = await this.fetchImpl(`${this.baseUrl}/v1/media/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: this.authHeaders(),
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) throw await parseErrorResponse(res);
      const json = await res.json().catch(() => null);
      const parsed = uploadResponseSchema.safeParse(json);
      if (!parsed.success) {
        throw new ApiClientError({
          code: 'INVALID_RESPONSE',
          message: 'The media upload response did not match the expected contract.',
          retryable: true,
          requestId: res.headers.get('x-request-id') ?? 'unknown',
          status: res.status,
        });
      }
    } catch (error) {
      if (error instanceof ApiClientError) throw error;
      const name = (error as { name?: string } | null)?.name;
      throw new ApiClientError({
        code: name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR',
        message:
          name === 'AbortError'
            ? 'The video upload timed out.'
            : friendlyNetworkMessage(this.baseUrl),
        retryable: true,
        requestId: 'client',
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async deleteMedia(id: string): Promise<void> {
    await this.requestJson(
      `/v1/media/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      z.object({ deleted: z.boolean() }).passthrough(),
      { timeoutMs: 15_000 },
    );
  }

  async stt(audioBase64: string, mime: 'audio/m4a' | 'audio/wav' | 'audio/mpeg'): Promise<string> {
    const result = await this.requestJson(
      '/v1/voice/stt',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mime, audioBase64 }),
      },
      sttResponseSchema,
      { timeoutMs: 20_000 },
    );
    return result.text;
  }
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  return new ApiClient(config);
}

/** User-facing explanation without tokens or internal details. */
export function describeApiError(error: unknown): string {
  if (error instanceof ApiClientError) {
    switch (error.code) {
      case 'NOT_CONFIGURED':
        return 'The local backend is not configured. Add its URL and pairing token in Settings.';
      case 'NETWORK_ERROR':
        return error.message;
      case 'TIMEOUT':
        return 'The local backend took too long to respond. Your local data is unchanged; try again when the server is reachable.';
      case 'SYNC_DISABLED':
        return 'Sync is disabled on the local backend. Start it with SYNC_ENABLED=true.';
      case 'VOICE_NOT_CONFIGURED':
        return 'Remote speech is not configured on the local backend. Type instead, or configure VOICE_PROVIDER=external.';
      case 'VOICE_PROVIDER_UNAVAILABLE':
        return 'The remote speech provider is unavailable. Type instead.';
      default:
        return error.message;
    }
  }
  if (error instanceof Error) return error.message;
  return 'An unexpected error occurred.';
}
