import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildServer, type BuildOptions } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase, migrate, schemaVersion } from '../src/db';
import { applySyncBatch, getChanges } from '../src/sync';
import { coachRequestSchema } from '@asc/contracts';

const TOKEN = 'test-pairing-token-0123456789';
const dirs: string[] = [];
const apps: FastifyInstance[] = [];

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'asc-api-test-'));
  dirs.push(d);
  return d;
}

async function makeApp(overrides: BuildOptions = {}): Promise<FastifyInstance> {
  const dir = tempDir();
  const app = await buildServer({
    pairingToken: TOKEN,
    dbPath: join(dir, 'api.sqlite'),
    mediaDir: join(dir, 'media'),
    syncEnabled: true,
    coachProvider: 'local',
    rateLimitMax: 10000,
    coachRateLimitMax: 10000,
    voiceProvider: 'device',
    llmApiKey: null,
    voiceApiKey: null,
    ...overrides,
  });
  apps.push(app);
  return app;
}

const auth = { authorization: `Bearer ${TOKEN}` };

function coachBody(overrides: Record<string, unknown> = {}) {
  return {
    requestId: 'req-1',
    question: 'What should my next load be?',
    consent: true,
    context: {
      exercise: 'BACK_SQUAT',
      loadKg: 100,
      targetReps: 5,
      confirmedReps: 5,
      effort: { type: 'RIR', value: 3 },
      coverage: 0.94,
      observations: [
        { id: 'obs-1', code: 'SQUAT_RANGE_VARIATION', explanation: 'Observed range was shorter than earlier reps.', coverage: 0.9 },
      ],
      progression: {
        reasonCode: 'MODERATE_EFFORT_TARGET_MET',
        explanation: 'Hold 100 kg for 5 reps.',
        proposedLoadKg: 100,
        proposedReps: 5,
      },
      recentWorkSets: [],
    },
    ...overrides,
  };
}

function mp4Bytes(payload = 'fake-video-bytes'): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt32BE(20, 0);
  header.write('ftyp', 4, 'latin1');
  header.write('isom', 8, 'latin1');
  return Buffer.concat([header, Buffer.from(payload)]);
}

function multipart(fields: Record<string, string>, file: { field: string; filename: string; mime: string; data: Buffer }): {
  payload: Buffer;
  headers: Record<string, string>;
} {
  const boundary = '----ascTestBoundary' + Math.random().toString(16).slice(2);
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
    ),
  );
  chunks.push(file.data);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop()!;
    await app.close().catch(() => undefined);
  }
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

describe('health and auth', () => {
  it('GET /health needs no auth and exposes capabilities without secrets', async () => {
    const app = await makeApp({ llmApiKey: 'secret-key', syncEnabled: false });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.schemaVersion).toBe(1);
    expect(body.capabilities).toEqual({ coach: 'local', sync: false, tts: false, stt: false });
    expect(JSON.stringify(body)).not.toContain('secret-key');
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it('rejects /v1 routes without or with a wrong token using the error envelope', async () => {
    const app = await makeApp();
    const a = await app.inject({ method: 'POST', url: '/v1/coach', payload: coachBody() });
    expect(a.statusCode).toBe(401);
    expect(a.json()).toMatchObject({ code: 'UNAUTHORIZED', retryable: false, requestId: expect.any(String) });
    const b = await app.inject({
      method: 'POST',
      url: '/v1/coach',
      headers: { authorization: 'Bearer nope' },
      payload: coachBody(),
    });
    expect(b.statusCode).toBe(401);
    expect(b.json().code).toBe('UNAUTHORIZED');
  });

  it('rejects schema-invalid bodies and echoes x-request-id', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/coach',
      headers: { ...auth, 'x-request-id': 'req-fixed-123' },
      payload: { requestId: 'r', question: '' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      code: 'VALIDATION_ERROR',
      message: expect.any(String),
      retryable: false,
      requestId: 'req-fixed-123',
    });
    expect(res.headers['x-request-id']).toBe('req-fixed-123');
  });
});

describe('coach', () => {
  it('local coach answers deterministically from real set facts with provider local', async () => {
    const app = await makeApp();
    const payload = coachBody();
    expect(coachRequestSchema.safeParse(payload).success).toBe(true);
    const res = await app.inject({ method: 'POST', url: '/v1/coach', headers: auth, payload });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider).toBe('local');
    expect(body.requestId).toBe('req-1');
    expect(body.answer).toContain('100 kg');
    expect(body.answer).toContain('Hold 100 kg for 5 reps.');
    expect(body.answer).toContain('RIR 3');
    expect(body.answer).toContain('94%');
    expect(body.observationIds).toEqual(['obs-1']);
    expect(body.limitation).toContain('does not assess safety');
    const res2 = await app.inject({ method: 'POST', url: '/v1/coach', headers: auth, payload });
    expect(res2.json().answer).toBe(body.answer);
  });

  it('local coach routes pain mentions to stop and seek professional advice', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/coach',
      headers: auth,
      payload: coachBody({ question: 'My knee hurts during squats, should I add weight?' }),
    });
    expect(res.json().answer.toLowerCase()).toContain('stop');
    expect(res.json().answer.toLowerCase()).toContain('health professional');
  });

  it('llm provider is used when configured, sends no secrets in response, and validates context', async () => {
    let seenAuth = '';
    let seenBody = '';
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      seenAuth = String((init?.headers as Record<string, string>)?.authorization ?? '');
      seenBody = String(init?.body ?? '');
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Keep 100 kg for 5 reps; your set was consistent.' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    const app = await makeApp({ coachProvider: 'llm', llmApiKey: 'sk-test-secret', fetchImpl });
    const res = await app.inject({ method: 'POST', url: '/v1/coach', headers: auth, payload: coachBody() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider).toBe('llm');
    expect(body.answer).toContain('Keep 100 kg');
    expect(JSON.stringify(body)).not.toContain('sk-test-secret');
    expect(seenAuth).toBe('Bearer sk-test-secret');
    expect(seenBody).toContain('MODERATE_EFFORT_TARGET_MET');
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.json().capabilities.coach).toBe('llm');
  });

  it('llm provider failure falls back to the local answer immediately', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response('nope', { status: 503 });
    }) as typeof fetch;
    const app = await makeApp({ coachProvider: 'llm', llmApiKey: 'sk-test', fetchImpl });
    const res = await app.inject({ method: 'POST', url: '/v1/coach', headers: auth, payload: coachBody() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider).toBe('local');
    expect(body.limitation).toContain('Online coach unavailable');
    expect(body.limitation).toContain('COACH_PROVIDER_UNAVAILABLE');
    expect(body.answer).toContain('100 kg');
    expect(calls).toBe(2); // one bounded retry on transient failure
  });

  it('llm provider retries once on a transient error before succeeding', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) return new Response('busy', { status: 429 });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Retried answer.' } }] }),
        { status: 200 },
      );
    }) as typeof fetch;
    const app = await makeApp({ coachProvider: 'llm', llmApiKey: 'sk-test', fetchImpl });
    const res = await app.inject({ method: 'POST', url: '/v1/coach', headers: auth, payload: coachBody() });
    expect(res.json().provider).toBe('llm');
    expect(res.json().answer).toBe('Retried answer.');
    expect(calls).toBe(2);
  });
});

describe('sync', () => {
  it('is disabled when SYNC_ENABLED=false', async () => {
    const app = await makeApp({ syncEnabled: false });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'dev-1', operations: [] },
    });
    expect(res.statusCode).toBe(501);
    expect(res.json().code).toBe('SYNC_DISABLED');
    const changes = await app.inject({ method: 'GET', url: '/v1/sync/changes', headers: auth });
    expect(changes.statusCode).toBe(501);
  });

  it('accepts metadata operations, is idempotent on duplicate keys and matches contract', async () => {
    const app = await makeApp();
    const op = {
      entityType: 'set',
      entityId: 'set-1',
      operation: 'upsert',
      revision: 1,
      idempotencyKey: 'idem-1',
      payload: { exercise: 'BACK_SQUAT', loadKg: 100, reps: 5 },
    };
    const first = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'dev-1', operations: [op] },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      acknowledged: [{ idempotencyKey: 'idem-1', revision: 1 }],
      conflicts: [],
      cursor: '1',
    });
    // Retrying the same idempotency key does not duplicate or bump the cursor.
    const retry = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'dev-1', operations: [op] },
    });
    expect(retry.json().acknowledged).toEqual([{ idempotencyKey: 'idem-1', revision: 1 }]);
    expect(retry.json().cursor).toBe('1');
    const changes = await app.inject({ method: 'GET', url: '/v1/sync/changes?cursor=0', headers: auth });
    expect(changes.json().changes).toHaveLength(1);
    expect(changes.json().changes[0]).toMatchObject({
      entityType: 'set',
      entityId: 'set-1',
      operation: 'upsert',
      revision: 1,
      payload: { exercise: 'BACK_SQUAT', loadKg: 100 },
    });
    // Incr fetch from cursor returns nothing new.
    const none = await app.inject({ method: 'GET', url: '/v1/sync/changes?cursor=1', headers: auth });
    expect(none.json().changes).toHaveLength(0);
  });

  it('reports conflicts without overwriting newer server revisions and retains both', async () => {
    const app = await makeApp();
    const base = {
      entityType: 'workout',
      entityId: 'w-1',
      operation: 'upsert',
      payload: { notes: 'server version' },
    };
    await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'dev-1', operations: [{ ...base, revision: 2, idempotencyKey: 'k1' }] },
    });
    const conflict = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: {
        deviceId: 'dev-2',
        operations: [{ ...base, revision: 1, idempotencyKey: 'k2', payload: { notes: 'client copy' } }],
      },
    });
    expect(conflict.json().conflicts).toEqual([
      { entityType: 'workout', entityId: 'w-1', serverRevision: 2, clientRevision: 1 },
    ]);
    expect(conflict.json().acknowledged).toEqual([]);
    const changes = await app.inject({ method: 'GET', url: '/v1/sync/changes', headers: auth });
    expect(changes.json().changes[0].payload).toEqual({ notes: 'server version' });
    // Newer revision overwrites.
    const newer = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'dev-2', operations: [{ ...base, revision: 3, idempotencyKey: 'k3', payload: { notes: 'newer' } }] },
    });
    expect(newer.json().acknowledged).toEqual([{ idempotencyKey: 'k3', revision: 3 }]);
    // Same revision, different payload is treated as conflict too (retain both).
    const sameRev = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'dev-2', operations: [{ ...base, revision: 3, idempotencyKey: 'k4', payload: { notes: 'divergent' } }] },
    });
    expect(sameRev.json().conflicts[0]).toMatchObject({ serverRevision: 3, clientRevision: 3 });
  });

  it('records deletes as tombstones with a cursor and paginates changes', async () => {
    const app = await makeApp();
    const ops = [
      { entityType: 'set', entityId: 's1', operation: 'upsert', revision: 1, idempotencyKey: 'a', payload: { n: 1 } },
      { entityType: 'set', entityId: 's2', operation: 'upsert', revision: 1, idempotencyKey: 'b', payload: { n: 2 } },
      { entityType: 'set', entityId: 's3', operation: 'upsert', revision: 1, idempotencyKey: 'c', payload: { n: 3 } },
      { entityType: 'set', entityId: 's2', operation: 'delete', revision: 2, idempotencyKey: 'd', payload: {} },
    ];
    const res = await app.inject({ method: 'POST', url: '/v1/sync/batch', headers: auth, payload: { deviceId: 'd', operations: ops } });
    expect(res.statusCode).toBe(200);
    expect(res.json().cursor).toBe('4');
    const page1 = await app.inject({ method: 'GET', url: '/v1/sync/changes?cursor=0&limit=2', headers: auth });
    expect(page1.json().changes).toHaveLength(2);
    expect(page1.json().hasMore).toBe(true);
    expect(page1.json().cursor).toBe('2');
    const page2 = await app.inject({ method: 'GET', url: '/v1/sync/changes?cursor=2&limit=2', headers: auth });
    expect(page2.json().changes.map((c: { entityId: string; operation: string }) => `${c.entityId}:${c.operation}`)).toEqual([
      's3:upsert',
      's2:delete',
    ]);
    expect(page2.json().changes[1].payload).toBeNull();
    expect(page2.json().hasMore).toBe(false);
    expect(page2.json().cursor).toBe('4');
  });

  it('rejects unknown entity types and oversized batches via schema validation', async () => {
    const app = await makeApp();
    const badType = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: { deviceId: 'd', operations: [{ entityType: 'secrets', entityId: 'x', operation: 'upsert', revision: 1, idempotencyKey: 'k', payload: {} }] },
    });
    expect(badType.statusCode).toBe(400);
    const tooMany = await app.inject({
      method: 'POST',
      url: '/v1/sync/batch',
      headers: auth,
      payload: {
        deviceId: 'd',
        operations: Array.from({ length: 51 }, (_, i) => ({ entityType: 'set', entityId: `s${i}`, operation: 'upsert', revision: 1, idempotencyKey: `k${i}`, payload: {} })),
      },
    });
    expect(tooMany.statusCode).toBe(400);
  });
});

describe('media', () => {
  it('uploads with checksum/size verification, serves with range support, and deletes idempotently', async () => {
    const dir = tempDir();
    const app = await makeApp({ dbPath: join(dir, 'api.sqlite'), mediaDir: join(dir, 'media') });
    const data = mp4Bytes('0123456789');
    const sha256 = createHash('sha256').update(data).digest('hex');
    const body = multipart(
      { setId: 'set-1', mime: 'video/mp4', byteSize: String(data.length), durationMs: '5000', sha256 },
      { field: 'file', filename: 'clip.mp4', mime: 'video/mp4', data },
    );
    const id = 'media_abc12345';
    const put = await app.inject({
      method: 'PUT',
      url: `/v1/media/${id}`,
      headers: { ...auth, ...body.headers },
      payload: body.payload,
    });
    expect(put.statusCode).toBe(201);
    expect(put.json()).toMatchObject({ id, setId: 'set-1', mime: 'video/mp4', byteSize: data.length, sha256, stored: true });
    expect(existsSync(join(dir, 'media', `${id}.bin`))).toBe(true);

    const get = await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: auth });
    expect(get.statusCode).toBe(200);
    expect(get.headers['content-type']).toBe('video/mp4');
    expect(get.headers['accept-ranges']).toBe('bytes');
    expect(Buffer.compare(get.rawPayload, data)).toBe(0);
    // Range request.
    const part = await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: { ...auth, range: 'bytes=4-11' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 4-11/${data.length}`);
    expect(part.rawPayload.toString()).toBe('ftypisom');
    const badRange = await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: { ...auth, range: 'bytes=999-1000' } });
    expect(badRange.statusCode).toBe(416);
    expect(badRange.json().code).toBe('RANGE_NOT_SATISFIABLE');

    // Duplicate PUT conflicts while present.
    const dup = await app.inject({ method: 'PUT', url: `/v1/media/${id}`, headers: { ...auth, ...body.headers }, payload: body.payload });
    expect(dup.statusCode).toBe(409);

    const del = await app.inject({ method: 'DELETE', url: `/v1/media/${id}`, headers: auth });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ id, deleted: true });
    expect(existsSync(join(dir, 'media', `${id}.bin`))).toBe(false);
    const delAgain = await app.inject({ method: 'DELETE', url: `/v1/media/${id}`, headers: auth });
    expect(delAgain.statusCode).toBe(200);
    const gone = await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: auth });
    expect(gone.statusCode).toBe(404);
  });

  it('rejects checksum mismatch, wrong size, non-MP4 content, bad mime and path-like ids', async () => {
    const dir = tempDir();
    const app = await makeApp({ dbPath: join(dir, 'api.sqlite'), mediaDir: join(dir, 'media') });
    const data = mp4Bytes('payload');
    const sha256 = createHash('sha256').update(data).digest('hex');
    const baseFields = { setId: 's', mime: 'video/mp4', byteSize: String(data.length), durationMs: '1000', sha256 };

    for (const [id, fields, fileData, mime, expected] of [
      ['bad_checksum_1', { ...baseFields, sha256: 'a'.repeat(64) }, data, 'video/mp4', 422],
      ['bad_size_1234', { ...baseFields, byteSize: String(data.length + 1) }, data, 'video/mp4', 422],
      ['not_mp4_1234', { ...baseFields, sha256: createHash('sha256').update(Buffer.concat([Buffer.from('notavideo-container'), data])).digest('hex'), byteSize: String(Buffer.concat([Buffer.from('notavideo-container'), data]).length) }, Buffer.concat([Buffer.from('notavideo-container'), data]), 'video/mp4', 415],
      ['bad_mime_1234', { ...baseFields, mime: 'video/webm' }, data, 'video/webm', 400],
      ['wrong_part_mime', baseFields, data, 'image/png', 415],
    ] as Array<[string, Record<string, string>, Buffer, string, number]>) {
      const body = multipart(fields, { field: 'file', filename: 'clip.mp4', mime, data: fileData });
      const res = await app.inject({ method: 'PUT', url: `/v1/media/${id}`, headers: { ...auth, ...body.headers }, payload: body.payload });
      expect(res.statusCode, id).toBe(expected);
      expect(res.json().code).toBeTruthy();
      expect(existsSync(join(dir, 'media', `${id}.bin`))).toBe(false);
    }
    const traversal = await app.inject({ method: 'PUT', url: '/v1/media/..%2F..%2Fetc%2Fpasswd', headers: { ...auth, ...multipart(baseFields, { field: 'file', filename: 'a.mp4', mime: 'video/mp4', data }).headers }, payload: multipart(baseFields, { field: 'file', filename: 'a.mp4', mime: 'video/mp4', data }).payload });
    expect(traversal.statusCode).toBe(400);
    const traversalGet = await app.inject({ method: 'GET', url: '/v1/media/..%2F..%2Fapi.sqlite', headers: auth });
    expect(traversalGet.statusCode).toBe(400);
  });

  it('requires authorization for media access', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/v1/media/media_abc12345' });
    expect(res.statusCode).toBe(401);
    const del = await app.inject({ method: 'DELETE', url: '/v1/media/media_abc12345' });
    expect(del.statusCode).toBe(401);
  });
});

describe('voice endpoints', () => {
  it('returns 501 when remote voice providers are not configured', async () => {
    const app = await makeApp();
    const tts = await app.inject({ method: 'POST', url: '/v1/voice/tts', headers: auth, payload: { text: 'Rep one' } });
    expect(tts.statusCode).toBe(501);
    expect(tts.json()).toMatchObject({ code: 'VOICE_NOT_CONFIGURED', retryable: false });
    const stt = await app.inject({
      method: 'POST',
      url: '/v1/voice/stt',
      headers: auth,
      payload: { mime: 'audio/wav', audioBase64: Buffer.from('RIFFxxxx').toString('base64') },
    });
    expect(stt.statusCode).toBe(501);
  });

  it('proxies TTS text bounds and STT audio with a mocked provider when configured', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url));
      if (String(url).endsWith('/audio/speech')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
      }
      return new Response(JSON.stringify({ text: 'set weight to one hundred kilograms' }), { status: 200 });
    }) as typeof fetch;
    const app = await makeApp({ voiceProvider: 'external', voiceApiKey: 'vk-secret', fetchImpl });
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.json().capabilities.tts).toBe(true);
    expect(health.json().capabilities.stt).toBe(true);
    const tts = await app.inject({ method: 'POST', url: '/v1/voice/tts', headers: auth, payload: { text: 'Rep two' } });
    expect(tts.statusCode).toBe(200);
    expect(tts.headers['content-type']).toBe('audio/mpeg');
    expect(tts.headers['cache-control']).toBe('no-store');
    expect(tts.rawPayload.length).toBe(4);
    const tooLong = await app.inject({ method: 'POST', url: '/v1/voice/tts', headers: auth, payload: { text: 'x'.repeat(301) } });
    expect(tooLong.statusCode).toBe(400);
    const stt = await app.inject({
      method: 'POST',
      url: '/v1/voice/stt',
      headers: auth,
      payload: { mime: 'audio/wav', audioBase64: Buffer.from('RIFFxxxxWAVE').toString('base64') },
    });
    expect(stt.statusCode).toBe(200);
    expect(stt.json()).toEqual({ text: 'set weight to one hundred kilograms' });
    expect(calls).toHaveLength(2);
  });
});

describe('persistence and migrations', () => {
  it('migrates from a clean DB once and keeps data across reopen', () => {
    const dir = tempDir();
    const dbPath = join(dir, 'nested', 'api.sqlite');
    const db = openDatabase(dbPath);
    expect(schemaVersion(db)).toBe(1);
    migrate(db);
    expect(schemaVersion(db)).toBe(1);
    const result = applySyncBatch(db, 'dev', [
      { entityType: 'set', entityId: 's1', operation: 'upsert', revision: 1, idempotencyKey: 'k', payload: { a: 1 } },
    ]);
    expect(result.acknowledged).toHaveLength(1);
    expect(getChanges(db, 0, 10).changes).toHaveLength(1);
    db.close();
    const db2 = openDatabase(dbPath);
    expect(getChanges(db2, 0, 10).changes).toHaveLength(1);
    db2.close();
  });

  it('rejects payloads over the body limit', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/coach',
      headers: { ...auth, 'content-type': 'application/json' },
      payload: JSON.stringify({ blob: 'x'.repeat(3 * 1024 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('config defaults', () => {
  it('loads safe defaults from an empty env', () => {
    const cfg = loadConfig({});
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.port).toBe(4000);
    expect(cfg.coachProvider).toBe('local');
    expect(cfg.syncEnabled).toBe(false);
    expect(cfg.voiceProvider).toBe('device');
    expect(cfg.ttsEnabled).toBe(false);
    expect(cfg.sttEnabled).toBe(false);
  });
});
