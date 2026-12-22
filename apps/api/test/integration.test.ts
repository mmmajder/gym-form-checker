import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/app';

/**
 * Opt-in integration test: starts the real HTTP server on a loopback port and
 * exercises auth + health + coach over TCP. Run with `pnpm test:integration`.
 */
describe.skipIf(process.env.RUN_INTEGRATION !== '1')('local API over HTTP (integration)', () => {
  it('serves health and authenticated coach over a real socket', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'asc-api-int-'));
    const token = 'integration-token-0123456789';
    const app = await buildServer({
      pairingToken: token,
      dbPath: join(dir, 'api.sqlite'),
      mediaDir: join(dir, 'media'),
      host: '127.0.0.1',
      port: 0,
      syncEnabled: true,
      coachProvider: 'local',
      rateLimitMax: 1000,
      coachRateLimitMax: 100,
    });
    try {
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const health = await fetch(`${address}/health`);
      expect(health.status).toBe(200);
      expect(((await health.json()) as { status: string }).status).toBe('ok');

      const unauth = await fetch(`${address}/v1/sync/changes`);
      expect(unauth.status).toBe(401);
      expect(((await unauth.json()) as { code: string }).code).toBe('UNAUTHORIZED');

      const res = await fetch(`${address}/v1/sync/batch`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'integration-device',
          operations: [
            { entityType: 'set', entityId: 'set-int-1', operation: 'upsert', revision: 1, idempotencyKey: 'int-1', payload: { exercise: 'FLAT_BENCH' } },
          ],
        }),
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { acknowledged: unknown[] }).acknowledged).toHaveLength(1);

      const changes = await fetch(`${address}/v1/sync/changes?cursor=0`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(((await changes.json()) as { changes: unknown[] }).changes).toHaveLength(1);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
