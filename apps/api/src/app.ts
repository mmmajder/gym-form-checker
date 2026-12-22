import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import {
  coachRequestSchema,
  mediaMetaSchema,
  MODEL_VERSION,
  RULES_VERSION,
  sttRequestSchema,
  syncBatchRequestSchema,
  ttsRequestSchema,
  type HealthResponse,
} from '@asc/contracts';
import { loadConfig, type ApiConfig } from './config';
import { errorEnvelope, HttpError, requestIdOf, sendError } from './errors';
import { llmCoachAnswer, localCoachAnswer, type FetchLike } from './coach';
import { openDatabase, schemaVersion, type Db } from './db';
import { applySyncBatch, currentCursor, getChanges } from './sync';

export const API_VERSION = '0.1.0';
const MAX_MEDIA_BYTES = 200 * 1024 * 1024;
const MAX_STT_BYTES = 3 * 1024 * 1024;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export type BuildOptions = Partial<ApiConfig> & {
  dbPath?: string;
  logger?: boolean;
  fetchImpl?: FetchLike;
};

function timingSafeEquals(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return 'invalid';
  const startText = m[1] ?? '';
  const endText = m[2] ?? '';
  let start: number;
  let end: number;
  if (startText === '' && endText === '') return 'invalid';
  if (startText === '') {
    const suffix = Number(endText);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startText);
    end = endText === '' ? size - 1 : Number(endText);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) return 'invalid';
  return { start, end: Math.min(end, size - 1) };
}

export async function buildServer(options: BuildOptions = {}): Promise<FastifyInstance> {
  const envConfig = loadConfig();
  const config: ApiConfig = { ...envConfig, ...options };
  // Capabilities follow provider configuration unless explicitly overridden.
  const externalVoice = config.voiceProvider === 'external' && Boolean(config.voiceApiKey);
  if (options.ttsEnabled === undefined) config.ttsEnabled = externalVoice;
  if (options.sttEnabled === undefined) config.sttEnabled = externalVoice;
  if (!config.pairingToken) {
    config.pairingToken = randomBytes(24).toString('base64url');
  }
  const db: Db = openDatabase(config.dbPath);
  await mkdir(config.mediaDir, { recursive: true });
  const fetchImpl = options.fetchImpl ?? fetch;

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 2 * 1024 * 1024,
    genReqId: () => randomUUID(),
  });

  // Never log authorization headers or bodies.
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', requestIdOf(request));
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = requestIdOf(request);
    if (error instanceof HttpError) {
      return sendError(reply, requestId, error);
    }
    const statusCode = typeof (error as { statusCode?: unknown }).statusCode === 'number'
      ? (error as { statusCode: number }).statusCode
      : 500;
    const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : '';
    if (statusCode === 429 || code === 'FST_ERR_RATE_LIMIT') {
      return sendError(reply, requestId, new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.', true));
    }
    if (statusCode === 413 || code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_FILES_LIMIT') {
      return sendError(reply, requestId, new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The request is larger than the configured limit.', false));
    }
    if (statusCode >= 400 && statusCode < 500) {
      return sendError(reply, requestId, new HttpError(statusCode, 'BAD_REQUEST', 'The request could not be processed.', false));
    }
    request.log.error({ err: { message: (error as Error).message } }, 'unhandled error');
    return sendError(reply, requestId, new HttpError(500, 'INTERNAL_ERROR', 'An unexpected server error occurred.', false));
  });

  await app.register(cors, {
    origin: [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'x-request-id', 'range'],
    maxAge: 600,
  });
  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    errorResponseBuilder: () => new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.', true),
  });
  await app.register(multipart, {
    limits: { fileSize: MAX_MEDIA_BYTES, files: 1, fields: 12, fieldSize: 4096 },
  });

  // Authentication for all /v1 routes: pair with the random dev token.
  app.addHook('preHandler', async (request) => {
    if (!request.url.startsWith('/v1/')) return;
    const header = request.headers.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token || !timingSafeEquals(token, config.pairingToken)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'A valid pairing token is required.', false);
    }
  });

  app.get('/health', async (): Promise<HealthResponse> => {
    const coachCapability = config.coachProvider === 'llm' && config.llmApiKey ? 'llm' : 'local';
    return {
      status: 'ok',
      apiVersion: API_VERSION,
      schemaVersion: schemaVersion(db),
      capabilities: {
        coach: coachCapability,
        sync: config.syncEnabled,
        tts: config.ttsEnabled,
        stt: config.sttEnabled,
      },
      modelVersion: MODEL_VERSION,
      rulesVersion: RULES_VERSION,
    };
  });

  /* ----------------------------- Coach ------------------------------ */

  app.post('/v1/coach', async (request, reply) => {
    const requestId = requestIdOf(request);
    const parsed = coachRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Coach request did not match the contract.', false);
    }
    const body = parsed.data;
    let response;
    let ok = true;
    if (config.coachProvider === 'llm' && config.llmApiKey) {
      try {
        response = await llmCoachAnswer(body, config, fetchImpl);
      } catch (error) {
        ok = false;
        const local = localCoachAnswer(body);
        local.limitation = `Online coach unavailable (${error instanceof HttpError ? error.code : 'COACH_PROVIDER_UNAVAILABLE'}); answered locally instead. ${local.limitation ?? ''}`.trim().slice(0, 400);
        response = local;
      }
    } else {
      response = localCoachAnswer(body);
    }
    try {
      db.prepare('INSERT OR IGNORE INTO coach_audit (request_id, provider, ok, created_at) VALUES (?, ?, ?, ?)').run(
        body.requestId,
        response.provider,
        ok ? 1 : 0,
        new Date().toISOString(),
      );
    } catch {
      /* audit failure must not break coaching */
    }
    return reply.code(200).send(response);
  });

  /* ------------------------------ Sync ------------------------------ */

  app.post('/v1/sync/batch', async (request) => {
    if (!config.syncEnabled) {
      throw new HttpError(501, 'SYNC_DISABLED', 'Sync is disabled on this server (SYNC_ENABLED=false).', false);
    }
    const parsed = syncBatchRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Sync batch did not match the contract.', false);
    }
    return applySyncBatch(db, parsed.data.deviceId, parsed.data.operations);
  });

  app.get('/v1/sync/changes', async (request) => {
    if (!config.syncEnabled) {
      throw new HttpError(501, 'SYNC_DISABLED', 'Sync is disabled on this server (SYNC_ENABLED=false).', false);
    }
    const query = request.query as { cursor?: unknown; limit?: unknown };
    const cursorText = typeof query.cursor === 'string' && /^\d{1,15}$/.test(query.cursor) ? query.cursor : '0';
    const limitRaw = typeof query.limit === 'string' ? Number(query.limit) : 50;
    const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.floor(limitRaw))) : 50;
    return getChanges(db, Number(cursorText), limit);
  });

  /* ------------------------------ Media ----------------------------- */

  app.put('/v1/media/:id', async (request, reply) => {
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    if (!ID_PATTERN.test(id)) {
      throw new HttpError(400, 'INVALID_MEDIA_ID', 'Media id must be 8-64 URL-safe characters.', false);
    }
    if (!request.isMultipart()) {
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Media upload must be multipart/form-data.', false);
    }
    const existing = db.prepare('SELECT id, deleted_at FROM media WHERE id = ?').get(id) as
      | { id: string; deleted_at: string | null }
      | undefined;
    if (existing && existing.deleted_at === null) {
      throw new HttpError(409, 'MEDIA_EXISTS', 'Media with this id already exists.', false);
    }

    const fields: Record<string, string> = {};
    let tempPath: string | null = null;
    let actualSize = 0;
    let actualSha = '';
    let declaredMime = '';
    let fileSeen = false;

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === 'field') {
          if (typeof part.value === 'string') fields[part.fieldname] = part.value;
          continue;
        }
        if (part.fieldname !== 'file' || fileSeen) {
          part.file.resume();
          throw new HttpError(400, 'VALIDATION_ERROR', 'Exactly one file field named "file" is required.', false);
        }
        fileSeen = true;
        declaredMime = part.mimetype;
        tempPath = join(config.mediaDir, `.upload-${id}-${randomUUID()}.part`);
        const hash = createHash('sha256');
        const meter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            actualSize += chunk.length;
            if (actualSize > MAX_MEDIA_BYTES) {
              cb(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Media exceeds the 200 MB limit.', false));
              return;
            }
            hash.update(chunk);
            cb(null, chunk);
          },
        });
        await pipeline(part.file, meter, createWriteStream(tempPath));
        actualSha = hash.digest('hex');
      }
    } catch (error) {
      if (tempPath) await unlink(tempPath).catch(() => undefined);
      if (error instanceof HttpError) throw error;
      const code = (error as { code?: string }).code;
      if (code === 'FST_REQ_FILE_TOO_LARGE') {
        throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Media exceeds the 200 MB limit.', false);
      }
      throw new HttpError(400, 'UPLOAD_FAILED', 'The upload could not be read.', true);
    }

    if (!fileSeen || !tempPath) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'A media file is required.', false);
    }

    const metaParsed = mediaMetaSchema.safeParse({
      setId: fields.setId ?? '',
      mime: fields.mime ?? declaredMime ?? '',
      byteSize: fields.byteSize !== undefined ? Number(fields.byteSize) : actualSize,
      durationMs: fields.durationMs !== undefined ? Number(fields.durationMs) : NaN,
      sha256: fields.sha256 ?? '',
    });
    if (!metaParsed.success) {
      await unlink(tempPath).catch(() => undefined);
      throw new HttpError(400, 'VALIDATION_ERROR', 'Media metadata is missing or invalid.', false);
    }
    const meta = metaParsed.data;
    if (declaredMime && declaredMime !== 'application/octet-stream' && declaredMime !== meta.mime) {
      await unlink(tempPath).catch(() => undefined);
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Declared MIME type does not match the uploaded part.', false);
    }
    if (meta.byteSize !== actualSize) {
      await unlink(tempPath).catch(() => undefined);
      throw new HttpError(422, 'CHECKSUM_MISMATCH', 'Declared byte size does not match the uploaded data.', false);
    }
    if (meta.sha256 !== actualSha) {
      await unlink(tempPath).catch(() => undefined);
      throw new HttpError(422, 'CHECKSUM_MISMATCH', 'Declared SHA-256 does not match the uploaded data.', false);
    }
    // Validate ISO-BMFF (MP4/MOV) signature: box size followed by 'ftyp' at offset 4.
    try {
      const { open } = await import('node:fs/promises');
      const fh = await open(tempPath, 'r');
      const header = Buffer.alloc(12);
      await fh.read(header, 0, 12, 0);
      await fh.close();
      const brand = header.subarray(8, 12).toString('latin1');
      const looksMp4 = header.subarray(4, 8).toString('latin1') === 'ftyp' && /^[A-Za-z0-9 .-]{4}$/.test(brand);
      if (!looksMp4) {
        throw new HttpError(415, 'UNSUPPORTED_CODEC', 'File content is not a recognized MP4/QuickTime container.', false);
      }
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'UPLOAD_FAILED', 'Could not validate the uploaded file.', true);
    }

    const relativePath = `media/${id}.bin`;
    const finalPath = join(config.mediaDir, `${id}.bin`);
    try {
      await rename(tempPath, finalPath);
    } catch {
      await unlink(tempPath).catch(() => undefined);
      throw new HttpError(500, 'STORAGE_ERROR', 'Could not finalize the upload.', true);
    }
    db.prepare(`
      INSERT INTO media (id, set_id, mime, byte_size, duration_ms, sha256, relative_path, created_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        set_id = excluded.set_id, mime = excluded.mime, byte_size = excluded.byte_size,
        duration_ms = excluded.duration_ms, sha256 = excluded.sha256,
        relative_path = excluded.relative_path, created_at = excluded.created_at, deleted_at = NULL
    `).run(id, meta.setId, meta.mime, meta.byteSize, meta.durationMs, meta.sha256, relativePath, new Date().toISOString());
    return reply.code(201).send({ id, ...meta, stored: true });
  });

  app.get('/v1/media/:id', async (request, reply) => {
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    if (!ID_PATTERN.test(id)) throw new HttpError(400, 'INVALID_MEDIA_ID', 'Invalid media id.', false);
    const row = db.prepare('SELECT mime, byte_size, relative_path, deleted_at FROM media WHERE id = ?').get(id) as
      | { mime: string; byte_size: number; relative_path: string; deleted_at: string | null }
      | undefined;
    if (!row || row.deleted_at !== null) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Media not found.', false);
    const path = join(config.mediaDir, `${id}.bin`);
    try {
      const info = await stat(path);
      const rangeHeader = request.headers.range;
      const parsed = parseRange(typeof rangeHeader === 'string' ? rangeHeader : undefined, info.size);
      if (parsed === 'invalid') {
        reply.header('content-range', `bytes */${info.size}`);
        throw new HttpError(416, 'RANGE_NOT_SATISFIABLE', 'Requested range is not valid for this media.', false);
      }
      reply.header('accept-ranges', 'bytes');
      reply.header('content-type', row.mime);
      reply.header('cache-control', 'private, no-store');
      if (parsed) {
        reply.code(206);
        reply.header('content-range', `bytes ${parsed.start}-${parsed.end}/${info.size}`);
        reply.header('content-length', parsed.end - parsed.start + 1);
        return reply.send(createReadStream(path, { start: parsed.start, end: parsed.end }));
      }
      reply.header('content-length', info.size);
      return reply.send(createReadStream(path));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Media file is unavailable.', false);
    }
  });

  app.delete('/v1/media/:id', async (request) => {
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    if (!ID_PATTERN.test(id)) throw new HttpError(400, 'INVALID_MEDIA_ID', 'Invalid media id.', false);
    const row = db.prepare('SELECT deleted_at FROM media WHERE id = ?').get(id) as
      | { deleted_at: string | null }
      | undefined;
    if (row && row.deleted_at === null) {
      db.prepare('UPDATE media SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    }
    await unlink(join(config.mediaDir, `${id}.bin`)).catch(() => undefined);
    return { id, deleted: true };
  });

  /* ------------------------------ Voice ----------------------------- */

  app.post('/v1/voice/tts', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!config.ttsEnabled || !config.voiceApiKey) {
      throw new HttpError(501, 'VOICE_NOT_CONFIGURED', 'Remote speech synthesis is not configured; use on-device speech.', false);
    }
    const parsed = ttsRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'TTS request did not match the contract.', false);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetchImpl(`${config.voiceBaseUrl}/audio/speech`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.voiceApiKey}` },
        body: JSON.stringify({
          model: config.voiceModelTts,
          voice: 'alloy',
          input: parsed.data.text,
          response_format: 'mp3',
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new HttpError(502, 'VOICE_PROVIDER_UNAVAILABLE', 'Speech provider failed.', true);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
        throw new HttpError(502, 'VOICE_PROVIDER_UNAVAILABLE', 'Speech provider returned an invalid audio size.', true);
      }
      reply.header('content-type', 'audio/mpeg');
      reply.header('cache-control', 'no-store');
      return reply.send(buffer);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'VOICE_PROVIDER_UNAVAILABLE', 'Speech provider is unavailable.', true);
    } finally {
      clearTimeout(timer);
    }
  });

  app.post(
    '/v1/voice/stt',
    { bodyLimit: 6 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request) => {
      if (!config.sttEnabled || !config.voiceApiKey) {
        throw new HttpError(501, 'VOICE_NOT_CONFIGURED', 'Remote speech recognition is not configured; use on-device speech.', false);
      }
      const parsed = sttRequestSchema.safeParse(request.body);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'STT request did not match the contract.', false);
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(parsed.data.audioBase64)) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Audio must be base64 encoded.', false);
      }
      const audio = Buffer.from(parsed.data.audioBase64, 'base64');
      if (audio.length === 0 || audio.length > MAX_STT_BYTES) {
        throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Audio exceeds the 3 MB limit.', false);
      }
      const ext = parsed.data.mime === 'audio/wav' ? 'wav' : parsed.data.mime === 'audio/mpeg' ? 'mp3' : 'm4a';
      const form = new FormData();
      form.append('model', config.voiceModelStt);
      form.append('file', new Blob([new Uint8Array(audio)], { type: parsed.data.mime }), `clip.${ext}`);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetchImpl(`${config.voiceBaseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${config.voiceApiKey}` },
          body: form,
          signal: controller.signal,
        });
        if (!res.ok) throw new HttpError(502, 'VOICE_PROVIDER_UNAVAILABLE', 'Speech provider failed.', true);
        const json = (await res.json()) as { text?: unknown };
        const text = typeof json.text === 'string' ? json.text.trim().slice(0, 500) : '';
        if (!text) throw new HttpError(502, 'VOICE_PROVIDER_UNAVAILABLE', 'Speech provider returned no text.', true);
        return { text };
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(502, 'VOICE_PROVIDER_UNAVAILABLE', 'Speech provider is unavailable.', true);
      } finally {
        clearTimeout(timer);
      }
    },
  );

  app.get('/v1/sync/state', async () => ({ cursor: currentCursor(db) }));

  app.decorate('apiConfig', config);
  app.addHook('onClose', async () => {
    db.close();
  });
  const _unused = errorEnvelope;
  const _req = null as unknown as FastifyRequest | null;
  void _unused;
  void _req;
  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    apiConfig?: ApiConfig;
  }
}

export { HttpError };
