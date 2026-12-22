#!/usr/bin/env node
/** Verifies every pinned asset listed in assets/models/manifest.json. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'assets', 'models', 'manifest.json'), 'utf8'));
let failed = false;

for (const model of manifest.models) {
  const path = join(root, model.localPath);
  if (!existsSync(path)) {
    console.error(`MISSING ${model.localPath} (run: pnpm setup:models)`);
    failed = true;
    continue;
  }
  const size = statSync(path).size;
  const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
  const ok = size === model.sizeBytes && digest === model.sha256;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${model.localPath} size=${size} sha256=${digest}`);
  if (!ok) failed = true;
}

const audioManifestPath = join(root, 'assets', 'audio', 'cues.manifest.json');
const mobileCopy = join(root, 'apps', 'mobile', 'assets', 'models', 'pose_landmarker_lite.task');
if (existsSync(mobileCopy)) {
  const model = manifest.models[0];
  const size = statSync(mobileCopy).size;
  const digest = createHash('sha256').update(readFileSync(mobileCopy)).digest('hex');
  const ok = size === model.sizeBytes && digest === model.sha256;
  console.log(`${ok ? 'OK  ' : 'FAIL'} apps/mobile/assets/models/pose_landmarker_lite.task size=${size} sha256=${digest}`);
  if (!ok) failed = true;
} else {
  console.error('MISSING apps/mobile/assets/models/pose_landmarker_lite.task (run: pnpm setup:models)');
  failed = true;
}

if (existsSync(audioManifestPath)) {
  const audio = JSON.parse(readFileSync(audioManifestPath, 'utf8'));
  const ids = new Set(audio.cues.map((c) => c.cueId));
  if (ids.size !== audio.cues.length) {
    console.error('FAIL assets/audio/cues.manifest.json has duplicate cue ids');
    failed = true;
  } else {
    console.log(`OK   assets/audio/cues.manifest.json (${audio.cues.length} cue definitions)`);
  }
}

if (failed) process.exit(1);
console.log('All pinned assets verified.');
