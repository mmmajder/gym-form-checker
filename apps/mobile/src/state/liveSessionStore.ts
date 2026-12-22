import { create } from 'zustand';
import type { Calibration, Exercise, SetType, Side, Unit } from '@asc/contracts';
import { MODEL_VERSION } from '@asc/contracts';
import type { CuePlayer } from '@/providers/types';
import { getSharedCuePlayer } from '@/providers/cuePlayer';
import { LiveController, type LiveState } from '@/services/liveController';
import { buildStoredSet, type CollectResult } from '@/services/session';
import type { StoredSet } from '@/db/repository';

export type LiveSessionConfig = {
  workoutId: string;
  setId: string;
  exercise: Exercise;
  side: Side;
  setType: SetType;
  setOrder: number;
  loadKg: number;
  enteredLoad: number | null;
  enteredUnit: Unit | null;
  targetReps: number;
  startedAtIso: string;
};

type LiveSessionStore = {
  config: LiveSessionConfig | null;
  controller: LiveController | null;
  live: LiveState | null;
  calibration: Calibration | null;
  calibrationId: string | null;
  endedAtIso: string | null;
  begin: (config: LiveSessionConfig, options?: { cuePlayer?: CuePlayer | null }) => LiveController;
  setCalibration: (calibration: Calibration) => void;
  markEnded: () => void;
  clear: () => void;
};

let unsubscribeCue: (() => void) | null = null;

export const useLiveSession = create<LiveSessionStore>((set, get) => ({
  config: null,
  controller: null,
  live: null,
  calibration: null,
  calibrationId: null,
  endedAtIso: null,
  begin(config, options) {
    const previous = get().controller;
    if (previous) previous.cancel();
    unsubscribeCue?.();
    const cuePlayer = options?.cuePlayer === undefined ? getSharedCuePlayer() : options.cuePlayer;
    const controller = new LiveController({
      setId: config.setId,
      exercise: config.exercise,
      side: config.side,
      cuePlayer,
      onChange: (live) => {
        set({ live });
      },
      onCalibration: (calibration) => {
        set({ calibration, calibrationId: calibration.id, live: { ...(get().live as LiveState), calibrated: true } });
      },
    });
    set({
      config,
      controller,
      live: controller.getState(),
      calibration: null,
      calibrationId: null,
      endedAtIso: null,
    });
    return controller;
  },
  setCalibration(calibration) {
    set({ calibration, calibrationId: calibration.id });
  },
  markEnded() {
    set({ endedAtIso: new Date().toISOString() });
  },
  clear() {
    unsubscribeCue?.();
    unsubscribeCue = null;
    const controller = get().controller;
    if (controller) controller.cancel();
    set({ config: null, controller: null, live: null, calibration: null, calibrationId: null, endedAtIso: null });
  },
}));

export function buildLiveStoredSet(args: {
  config: LiveSessionConfig;
  collected: CollectResult;
  calibration: Calibration | null;
  status: 'COMPLETE' | 'INTERRUPTED' | 'DRAFT';
  endedAtIso: string | null;
  calibrationId?: string | null;
}): StoredSet {
  const { config, collected, calibration } = args;
  return buildStoredSet({
    id: config.setId,
    workoutId: config.workoutId,
    exercise: config.exercise,
    mode: 'LIVE',
    setType: config.setType,
    setOrder: config.setOrder,
    loadKg: config.loadKg,
    enteredLoad: config.enteredLoad,
    enteredUnit: config.enteredUnit,
    targetReps: config.targetReps,
    confirmedReps: null,
    effort: null,
    painReported: false,
    status: args.status,
    startedAt: config.startedAtIso,
    endedAt: args.endedAtIso,
    reps: [...collected.reps, ...collected.partials],
    observations: collected.observations,
    notes: null,
    interrupted: args.status === 'INTERRUPTED',
    calibrationId: args.calibrationId ?? calibration?.id ?? null,
    analysisVersion: MODEL_VERSION,
    sourceUri: null,
    revision: 1,
    updatedAt: args.endedAtIso ?? new Date().toISOString(),
  });
}
