#!/usr/bin/env node
/**
 * Fetches the pinned MediaPipe Pose Landmarker Lite model into assets/models
 * and verifies its size and SHA-256. Refuses to use an unpinned or altered file.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
const require = createRequire(import.meta.url);
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'assets', 'models', 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const model = manifest.models[0];
const target = join(root, model.localPath);
const mobileTarget = join(root, 'apps', 'mobile', 'assets', 'models', 'pose_landmarker_lite.task');
function syncMobileCopy() {
  mkdirSync(dirname(mobileTarget), { recursive: true });
  const tmp = `${mobileTarget}.tmp`;
  const bytes = readFileSync(target);
  const { writeFileSync } = require('node:fs');
  writeFileSync(tmp, bytes);
  renameSync(tmp, mobileTarget);
}
const cached = process.env.ASC_MODEL_CACHE
  ? join(process.env.ASC_MODEL_CACHE, 'pose_landmarker_lite.task')
  : null;

function sha256File(path) {
  const hash = createHash('sha256');
  hash.update(readFileSync(path));
  return hash.digest('hex');
}

function verify(path) {
  if (!existsSync(path)) return { ok: false, reason: 'missing' };
  const size = statSync(path).size;
  if (size !== model.sizeBytes) return { ok: false, reason: `size ${size} != ${model.sizeBytes}` };
  const digest = sha256File(path);
  if (digest !== model.sha256) return { ok: false, reason: `sha256 ${digest} != ${model.sha256}` };
  return { ok: true, digest, size };
}

mkdirSync(dirname(target), { recursive: true });

const existing = verify(target);
if (existing.ok) {
  console.log(`[setup-models] ${model.localPath} already present and verified (${existing.size} bytes, sha256 ${existing.digest}).`);
  const mobileExisting = existsSync(mobileTarget) ? verify(mobileTarget) : { ok: false };
  if (!mobileExisting.ok) {
    syncMobileCopy();
    console.log('[setup-models] copied verified model into apps/mobile/assets/models/ for Metro bundling.');
  }
  process.exit(0);
}

if (cached && verify(cached).ok) {
  console.log(`[setup-models] copying verified cached model from ${cached}`);
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  const bytes = readFileSync(cached);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(tmp, bytes);
  renameSync(tmp, target);
  const check = verify(target);
  if (!check.ok) {
    console.error(`[setup-models] verification failed after copy: ${check.reason}`);
    process.exit(1);
  }
  console.log(`[setup-models] verified ${model.localPath} (${check.size} bytes, sha256 ${check.digest}).`);
  syncMobileCopy();
  process.exit(0);
}

if (process.env.ASC_OFFLINE === '1') {
  console.error(`[setup-models] ${model.localPath} is missing/invalid and ASC_OFFLINE=1; cannot download.`);
  process.exit(1);
}

console.log(`[setup-models] downloading ${model.url}`);
const tmp = `${target}.download`;
try {
  const res = await fetch(model.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  const check = verify(tmp);
  if (!check.ok) throw new Error(`pinned verification failed: ${check.reason}`);
  renameSync(tmp, target);
  console.log(`[setup-models] verified ${model.localPath} (${check.size} bytes, sha256 ${check.digest}).`);
  syncMobileCopy();
} catch (error) {
  try {
    if (existsSync(tmp)) unlinkSync(tmp);
  } catch {
    /* ignore */
  }
  console.error(`[setup-models] ERROR: ${error instanceof Error ? error.message : String(error)}`);
  console.error('[setup-models] If this machine has no network, provide a verified copy via ASC_MODEL_CACHE or place it manually at ' + model.localPath);
  process.exit(1);
}
