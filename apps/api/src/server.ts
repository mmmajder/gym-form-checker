import { config as loadDotenv } from 'dotenv';
import { randomBytes } from 'node:crypto';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildServer } from './app';
import { loadConfig } from './config';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
// Load root .env first, then optional apps/api/.env without overriding already-set variables.
loadDotenv({ path: resolve(repoRoot, '.env') });
loadDotenv({ path: resolve(repoRoot, 'apps/api/.env') });

function resolveFromRoot(path: string): string {
  if (path === ':memory:' || isAbsolute(path)) return path;
  return resolve(repoRoot, path);
}

async function main(): Promise<void> {
  const config = loadConfig();
  const envToken = config.pairingToken;
  if (!envToken) {
    config.pairingToken = randomBytes(24).toString('base64url');
  }
  config.dbPath = resolveFromRoot(config.dbPath);
  config.mediaDir = resolveFromRoot(config.mediaDir);
  const app = await buildServer({ ...config, logger: true });
  const effective = app.apiConfig!;
  if (!envToken) {
    console.warn('[api] API_TOKEN not set; generated an ephemeral pairing token for this run:');
    console.warn(`[api] pairing token: ${effective.pairingToken}`);
    console.warn('[api] set API_TOKEN in .env for a stable token; never commit it');
  }
  await app.listen({ host: effective.host, port: effective.port });
  console.log(`[api] listening on http://${effective.host}:${effective.port} (coach=${effective.coachProvider === 'llm' && effective.llmApiKey ? 'llm' : 'local'}, sync=${effective.syncEnabled}, voice=${effective.voiceProvider})`);
}

main().catch((error) => {
  console.error('[api] failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
