import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDeadliftHipLead,
  buildSyntheticSequence,
  SYNTHETIC_LABEL,
} from './synth';

/**
 * Writes deterministic SYNTHETIC fixtures to packages/test-fixtures/generated.
 * These files are labelled and must never be presented as recorded pose data.
 */
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'generated');
mkdirSync(outDir, { recursive: true });

const fixtures = {
  'squat-3-synthetic': buildSyntheticSequence({ exercise: 'BACK_SQUAT' }),
  'bench-3-synthetic': buildSyntheticSequence({ exercise: 'FLAT_BENCH' }),
  'deadlift-3-synthetic': buildSyntheticSequence({ exercise: 'CONVENTIONAL_DEADLIFT' }),
  'deadlift-3-hip-lead-synthetic': buildDeadliftHipLead(),
};

for (const [name, seq] of Object.entries(fixtures)) {
  const payload = {
    kind: SYNTHETIC_LABEL,
    notice: seq.notice,
    exercise: seq.exercise,
    label: seq.label,
    expected: seq.expected,
    samples: seq.samples,
  };
  const file = join(outDir, `${name}.json`);
  writeFileSync(file, JSON.stringify(payload));
  console.log(`wrote ${file} (${seq.samples.length} samples)`);
}
