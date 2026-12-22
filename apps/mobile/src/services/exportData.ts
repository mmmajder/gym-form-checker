import { PROVENANCE, listAllMedia, listRecentSets, listWorkouts, listProposalsForSet } from '@/db/repository';
import { buildCsvExport, buildJsonExport, type ExportMedia, type ExportProposal, type ExportSet, type ExportWorkout } from './export';

export async function buildExports(appVersion: string): Promise<{ csv: string; json: string }> {
  const [workouts, sets, media] = await Promise.all([listWorkouts(500), listRecentSets(500), listAllMedia()]);
  const proposals: ExportProposal[] = [];
  for (const set of sets) {
    const rows = await listProposalsForSet(set.id);
    for (const p of rows) {
      proposals.push({
        id: p.id,
        setId: p.setId,
        scope: p.scope,
        proposedLoadKg: p.proposedLoadKg,
        proposedReps: p.proposedReps,
        reasonCode: p.reasonCode,
        explanation: p.explanation,
        policyVersion: p.policyVersion,
        state: p.state,
        acceptedLoadKg: p.acceptedLoadKg,
        acceptedReps: p.acceptedReps,
        createdAt: p.createdAt,
      });
    }
  }
  const exportWorkouts: ExportWorkout[] = workouts.map((w) => ({
    id: w.id,
    startedAt: w.startedAt,
    endedAt: w.endedAt,
    status: w.status,
    notes: w.notes,
    revision: w.revision,
  }));
  const exportSets: ExportSet[] = sets.map((s) => ({
    id: s.id,
    workoutId: s.workoutId,
    exercise: s.exercise,
    mode: s.mode,
    setType: s.setType,
    setOrder: s.setOrder,
    loadKg: s.loadKg,
    enteredLoad: s.enteredLoad,
    enteredUnit: s.enteredUnit,
    targetReps: s.targetReps,
    detectedReps: s.detectedReps,
    confirmedReps: s.confirmedReps,
    effort: s.effort,
    painReported: s.painReported,
    status: s.status,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    coverage: s.coverage,
    interrupted: s.interrupted,
    notes: s.notes,
    revision: s.revision,
    reps: s.reps.map((r) => ({
      index: r.index,
      startMs: r.startMs,
      completionMs: r.completionMs,
      partial: r.partial,
      reviewRequired: r.reviewRequired,
      coverage: r.coverage,
    })),
    observations: s.observations.map((o) => ({
      code: o.code,
      state: o.state,
      coverage: o.coverage,
      explanation: o.explanation,
      startMs: o.startMs,
      endMs: o.endMs,
    })),
  }));
  const exportMedia: ExportMedia[] = media.map((m) => ({
    id: m.id,
    setId: m.setId,
    mime: m.mime,
    durationMs: m.durationMs,
    byteSize: m.byteSize,
    sha256: m.sha256,
    retained: m.retained,
    syncStatus: m.syncStatus,
    createdAt: m.createdAt,
  }));
  const csv = buildCsvExport(exportWorkouts, exportSets);
  const json = buildJsonExport({
    workouts: exportWorkouts,
    sets: exportSets,
    proposals,
    media: exportMedia,
    provenance: {
      exportedAt: new Date().toISOString(),
      appVersion,
      schemaVersion: PROVENANCE.schemaVersion,
      modelVersion: PROVENANCE.modelVersion,
      rulesVersion: PROVENANCE.rulesVersion,
      policyVersion: PROVENANCE.policyVersion,
      configVersion: 'engine-config-v1',
      notice:
        'Prototype export. Automatic rep counts are estimates from on-device pose landmarks; confirmed values are stored separately. No form or safety score is produced. Not medical advice.',
    },
  });
  return { csv, json };
}
