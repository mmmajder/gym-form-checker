import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXERCISES, SIDES, poseSampleSchema } from '../packages/contracts/src/index';
import { runFilePoseSamples } from '../apps/mobile/src/services/analyze';

const [manifest, directory] = process.argv.slice(2);
if (!manifest || !directory) throw new Error('Expected a labels JSON file and a pose directory');
const clips = JSON.parse(readFileSync(manifest, 'utf8'));
if (!Array.isArray(clips) || !clips.length) throw new Error('Empty manifest');
const seen = new Set<string>();
const results = clips.map(({ id, exercise, side, expected }) => {
  if (
    typeof id !== 'string' ||
    !/^[a-zA-Z0-9_-]+$/.test(id) ||
    seen.has(id) ||
    !EXERCISES.includes(exercise) ||
    !SIDES.includes(side) ||
    !Number.isInteger(expected) ||
    expected < 0
  ) {
    throw new Error('Invalid or duplicate label: ' + id);
  }
  seen.add(id);
  const data = JSON.parse(readFileSync(join(directory, id + '.poses.json'), 'utf8'));
  const samples = poseSampleSchema.array().parse(data);
  const first = samples[0];
  if (
    !first ||
    samples.some(
      (s, i) =>
        s.source !== 'FILE' ||
        s.modelVersion !== first.modelVersion ||
        (i > 0 && s.sourceTimeMs <= samples[i - 1]!.sourceTimeMs),
    )
  ) {
    throw new Error('Expected ordered file samples from one model: ' + id);
  }
  const run = runFilePoseSamples({ setId: id, exercise, side, samples });
  const { detectedReps, partials, reps } = run.collected;
  return {
    id,
    exercise,
    side,
    expected,
    detectedReps,
    error: detectedReps - expected,
    calibrated: Boolean(run.calibration),
    started: run.started,
    partials: partials.length,
    frames: samples.length,
    missingPose: samples.filter((s) => !s.landmarks.length).length,
    model: first.modelVersion,
    warnings: run.warnings,
    reps: reps.map(({ startMs, turnMs, completionMs }) => ({ startMs, turnMs, completionMs })),
  };
});

const summary = [...EXERCISES, 'ALL']
  .map((exercise) => {
    const rows = results.filter((r) => exercise === 'ALL' || r.exercise === exercise);
    if (!rows.length) return null;
    const total = (metric: (row: (typeof results)[number]) => number) =>
      rows.reduce((sum, row) => sum + metric(row), 0);
    return {
      exercise,
      sets: rows.length,
      expected: total((r) => r.expected),
      detected: total((r) => r.detectedReps),
      exact: rows.filter((r) => r.error === 0).length,
      calibrated: rows.filter((r) => r.calibrated).length,
      meanAbsoluteError: total((r) => Math.abs(r.error)) / rows.length,
    };
  })
  .filter(Boolean);
console.log(JSON.stringify({ summary, results }, null, 2));
