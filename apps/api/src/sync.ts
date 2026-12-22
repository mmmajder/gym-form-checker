import type { Db } from './db';

export type SyncOp = {
  entityType: 'workout' | 'set' | 'observation' | 'proposal' | 'media_meta';
  entityId: string;
  operation: 'upsert' | 'delete';
  revision: number;
  idempotencyKey: string;
  payload: Record<string, unknown>;
};

export type SyncResult = {
  acknowledged: Array<{ idempotencyKey: string; revision: number }>;
  conflicts: Array<{ entityType: string; entityId: string; serverRevision: number; clientRevision: number }>;
  cursor: string;
};

export type ChangeEntry = {
  entityType: string;
  entityId: string;
  operation: 'upsert' | 'delete';
  revision: number;
  payload: Record<string, unknown> | null;
  cursor: string;
  updatedAt: string;
};

function nextSeq(db: Db): number {
  const row = db.prepare('SELECT COALESCE(MAX(change_seq), 0) AS m FROM sync_changes').get() as { m: number };
  return row.m + 1;
}

/**
 * Applies a batch idempotently in one transaction.
 * - Duplicate idempotency keys are acknowledged without re-applying.
 * - A server revision >= the incoming revision with different content is a
 *   conflict: both copies are retained (server state stays, the client gets
 *   serverRevision to resolve explicitly).
 * - Delete records a tombstone and an append-only change entry; there is no
 *   silent removal without acknowledgement.
 */
export function applySyncBatch(db: Db, deviceId: string, operations: readonly SyncOp[]): SyncResult {
  const now = new Date().toISOString();
  const acknowledged: SyncResult['acknowledged'] = [];
  const conflicts: SyncResult['conflicts'] = [];

  const getIdem = db.prepare('SELECT acknowledged_json FROM sync_idempotency WHERE idempotency_key = ?');
  const getRecord = db.prepare(
    'SELECT revision, payload_json, deleted FROM sync_records WHERE entity_type = ? AND entity_id = ?',
  );
  const upsertRecord = db.prepare(`
    INSERT INTO sync_records (entity_type, entity_id, revision, payload_json, deleted, change_seq, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET
      revision = excluded.revision,
      payload_json = excluded.payload_json,
      deleted = excluded.deleted,
      change_seq = excluded.change_seq,
      updated_at = excluded.updated_at
  `);
  const insertChange = db.prepare(`
    INSERT INTO sync_changes (change_seq, entity_type, entity_id, operation, revision, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertIdem = db.prepare(`
    INSERT INTO sync_idempotency (idempotency_key, entity_type, entity_id, revision, acknowledged_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const upsertTombstone = db.prepare(`
    INSERT INTO sync_tombstones (entity_type, entity_id, revision, deleted_at, change_seq)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET
      revision = excluded.revision,
      deleted_at = excluded.deleted_at,
      change_seq = excluded.change_seq
  `);
  const deleteTombstone = db.prepare('DELETE FROM sync_tombstones WHERE entity_type = ? AND entity_id = ?');

  const run = db.transaction(() => {
    for (const op of operations) {
      const prior = getIdem.get(op.idempotencyKey) as { acknowledged_json: string } | undefined;
      if (prior) {
        const ack = JSON.parse(prior.acknowledged_json) as { idempotencyKey: string; revision: number };
        acknowledged.push({ idempotencyKey: ack.idempotencyKey, revision: ack.revision });
        continue;
      }
      const existing = getRecord.get(op.entityType, op.entityId) as
        | { revision: number; payload_json: string; deleted: number }
        | undefined;
      const payloadJson = JSON.stringify(op.payload);

      if (existing && existing.revision === op.revision) {
        const sameContent =
          existing.payload_json === payloadJson && Boolean(existing.deleted) === (op.operation === 'delete');
        if (sameContent) {
          // Same revision, same content: idempotent acknowledgement, no new change entry.
          insertIdem.run(
            op.idempotencyKey,
            op.entityType,
            op.entityId,
            existing.revision,
            JSON.stringify({ idempotencyKey: op.idempotencyKey, revision: existing.revision }),
            now,
          );
          acknowledged.push({ idempotencyKey: op.idempotencyKey, revision: existing.revision });
          continue;
        }
        conflicts.push({
          entityType: op.entityType,
          entityId: op.entityId,
          serverRevision: existing.revision,
          clientRevision: op.revision,
        });
        continue;
      }
      if (existing && existing.revision > op.revision) {
        conflicts.push({
          entityType: op.entityType,
          entityId: op.entityId,
          serverRevision: existing.revision,
          clientRevision: op.revision,
        });
        continue;
      }

      const seq = nextSeq(db);
      insertChange.run(seq, op.entityType, op.entityId, op.operation, op.revision, payloadJson, now);
      if (op.operation === 'delete') {
        upsertRecord.run(op.entityType, op.entityId, op.revision, payloadJson, 1, seq, now);
        upsertTombstone.run(op.entityType, op.entityId, op.revision, now, seq);
      } else {
        upsertRecord.run(op.entityType, op.entityId, op.revision, payloadJson, 0, seq, now);
        deleteTombstone.run(op.entityType, op.entityId);
      }
      insertIdem.run(
        op.idempotencyKey,
        op.entityType,
        op.entityId,
        op.revision,
        JSON.stringify({ idempotencyKey: op.idempotencyKey, revision: op.revision }),
        now,
      );
      acknowledged.push({ idempotencyKey: op.idempotencyKey, revision: op.revision });
    }
  });
  run();
  void deviceId;
  return { acknowledged, conflicts, cursor: currentCursor(db) };
}

export function currentCursor(db: Db): string {
  const row = db.prepare('SELECT COALESCE(MAX(change_seq), 0) AS m FROM sync_changes').get() as { m: number };
  return String(row.m);
}

export function getChanges(
  db: Db,
  cursor: number,
  limit: number,
): { changes: ChangeEntry[]; cursor: string; hasMore: boolean } {
  const rows = db
    .prepare(
      `SELECT change_seq, entity_type, entity_id, operation, revision, payload_json, created_at
       FROM sync_changes WHERE change_seq > ? ORDER BY change_seq ASC LIMIT ?`,
    )
    .all(cursor, limit + 1) as Array<{
    change_seq: number;
    entity_type: string;
    entity_id: string;
    operation: 'upsert' | 'delete';
    revision: number;
    payload_json: string;
    created_at: string;
  }>;
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const changes: ChangeEntry[] = page.map((r) => ({
    entityType: r.entity_type,
    entityId: r.entity_id,
    operation: r.operation,
    revision: r.revision,
    payload: r.operation === 'delete' ? null : (JSON.parse(r.payload_json) as Record<string, unknown>),
    cursor: String(r.change_seq),
    updatedAt: r.created_at,
  }));
  const nextCursor = page.length > 0 ? String(page[page.length - 1]!.change_seq) : String(cursor);
  return { changes, cursor: nextCursor, hasMore };
}
