import type { SyncBatchRequest, SyncBatchResponse } from '@asc/contracts';
import type { SyncProvider } from '@/providers/types';
import {
  getDeviceId,
  getSyncState,
  listPendingOutbox,
  markOutboxAcknowledged,
  markOutboxFailed,
  recordSyncConflict,
  setSyncState,
  listRecentSets,
  getSet,
  getProposal,
  listProposalsForSet,
  listAllMedia,
  type PendingOutboxItem,
} from '@/db/repository';
import { ApiClientError, describeApiError } from './apiClient';

export type SyncFlushResult = {
  pushed: number;
  conflicts: number;
  cursor: string;
  pendingAfter: number;
  error: string | null;
  disabled: boolean;
};

export function toSyncOperation(item: PendingOutboxItem) {
  return {
    entityType: item.entityType === 'media_meta' ? ('media_meta' as const) : item.entityType,
    entityId: item.entityId,
    operation: item.operation,
    revision: item.revision,
    idempotencyKey: item.idempotencyKey,
    payload: item.payload,
  };
}

async function findLocalPayload(item: PendingOutboxItem): Promise<Record<string, unknown>> {
  try {
    if (item.entityType === 'set') {
      const set = await getSet(item.entityId);
      if (set) {
        return {
          id: set.id,
          workoutId: set.workoutId,
          exercise: set.exercise,
          mode: set.mode,
          status: set.status,
          revision: set.revision,
          updatedAt: set.updatedAt,
          confirmedReps: set.confirmedReps,
          effort: set.effort,
          painReported: set.painReported,
        };
      }
    }
    if (item.entityType === 'proposal') {
      const proposal = await getProposal(item.entityId);
      if (proposal) {
        return {
          id: proposal.id,
          setId: proposal.setId,
          state: proposal.state,
          acceptedLoadKg: proposal.acceptedLoadKg,
          acceptedReps: proposal.acceptedReps,
          updatedAt: proposal.updatedAt,
        };
      }
    }
  } catch {
    /* fall back to the queued payload snapshot */
  }
  return item.payload;
}

/**
 * Pushes one bounded batch of pending local operations. Only transient errors
 * (network/timeout/5xx/429) leave items queued for retry; permanent 4xx errors
 * mark the batch failed with a user-facing reason.
 */
export async function flushOutbox(provider: SyncProvider): Promise<SyncFlushResult> {
  const deviceId = await getDeviceId();
  const cursorBefore = (await getSyncState('syncCursor')) ?? '0';
  const items = await listPendingOutbox(50);
  if (items.length === 0) {
    return { pushed: 0, conflicts: 0, cursor: cursorBefore, pendingAfter: 0, error: null, disabled: false };
  }
  const request: SyncBatchRequest = {
    deviceId,
    operations: items.map(toSyncOperation),
  };
  try {
    const response: SyncBatchResponse = await provider.push(request);
    const acked = new Set(response.acknowledged.map((a) => a.idempotencyKey));
    const ackedIds = items.filter((i) => acked.has(i.idempotencyKey)).map((i) => i.id);
    await markOutboxAcknowledged(ackedIds);
    for (const conflict of response.conflicts) {
      const item = items.find(
        (i) => i.entityType === conflict.entityType && i.entityId === conflict.entityId,
      );
      if (!item) continue;
      const stillPending = await listPendingOutbox(50);
      if (stillPending.some((p) => p.id === item.id)) {
        await markOutboxFailed([item.id], 'CONFLICT: server already has a different revision; resolve manually');
        await recordSyncConflict({
          entityType: conflict.entityType,
          entityId: conflict.entityId,
          serverRevision: conflict.serverRevision,
          clientRevision: conflict.clientRevision,
          localPayload: await findLocalPayload(item),
        });
      }
    }
    await setSyncState('syncCursor', response.cursor);
    await setSyncState('lastSyncAt', new Date().toISOString());
    await setSyncState('lastSyncError', '');
    const remaining = await listPendingOutbox(50);
    return {
      pushed: ackedIds.length,
      conflicts: response.conflicts.length,
      cursor: response.cursor,
      pendingAfter: remaining.length,
      error: null,
      disabled: false,
    };
  } catch (error) {
    const message = describeApiError(error);
    const retryable = error instanceof ApiClientError ? error.retryable : true;
    if (error instanceof ApiClientError && !error.retryable) {
      await markOutboxFailed(items.map((i) => i.id), `${error.code}: ${message}`);
    }
    await setSyncState('lastSyncError', message);
    const remaining = await listPendingOutbox(50);
    return {
      pushed: 0,
      conflicts: 0,
      cursor: cursorBefore,
      pendingAfter: remaining.length,
      error: message,
      disabled: error instanceof ApiClientError && error.code === 'SYNC_DISABLED',
    };
  }
}

export type UploadMediaResult =
  | { ok: true }
  | { ok: false; error: string; disabled?: boolean };

export function buildMediaFormFields(meta: {
  setId: string;
  mime: 'video/mp4' | 'video/quicktime';
  byteSize: number;
  durationMs: number;
  sha256: string;
}): { setId: string; mime: string; byteSize: string; durationMs: string; sha256: string } {
  return {
    setId: meta.setId,
    mime: meta.mime,
    byteSize: String(meta.byteSize),
    durationMs: String(Math.round(meta.durationMs)),
    sha256: meta.sha256,
  };
}

/** Convenience view for the Settings sync panel. Never throws. */
export async function syncSnapshot(): Promise<{
  pending: number;
  failed: number;
  lastSyncAt: string | null;
  lastError: string | null;
  cursor: string;
  conflicts: number;
  queuedMedia: number;
}> {
  const items = await listPendingOutbox(200);
  const pending = items.filter((i) => i.status === 'pending').length;
  const failed = items.filter((i) => i.status === 'failed').length;
  const media = await listAllMedia();
  let conflicts = 0;
  try {
    const { listSyncConflicts } = await import('@/db/repository');
    conflicts = (await listSyncConflicts()).length;
  } catch {
    conflicts = 0;
  }
  return {
    pending,
    failed,
    lastSyncAt: (await getSyncState('lastSyncAt')) ?? null,
    lastError: (await getSyncState('lastSyncError')) || null,
    cursor: (await getSyncState('syncCursor')) ?? '0',
    conflicts,
    queuedMedia: media.filter((m) => m.retained && m.syncStatus === 'PENDING').length,
  };
}

export async function loadHistory(): Promise<{
  recentSets: Awaited<ReturnType<typeof listRecentSets>>;
  proposalsBySet: Map<string, Awaited<ReturnType<typeof listProposalsForSet>>>;
}> {
  const recentSets = await listRecentSets(100);
  const proposalsBySet = new Map<string, Awaited<ReturnType<typeof listProposalsForSet>>>();
  for (const set of recentSets) {
    proposalsBySet.set(set.id, await listProposalsForSet(set.id));
  }
  return { recentSets, proposalsBySet };
}
