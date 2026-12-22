import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = Database.Database;

export const SCHEMA_VERSION = 1;

const MIGRATIONS: Array<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      -- Single local developer profile. Holds no cloud credentials.
      CREATE TABLE IF NOT EXISTS profile (
        id TEXT PRIMARY KEY,
        units TEXT NOT NULL DEFAULT 'kg' CHECK (units IN ('kg','lb')),
        experience TEXT,
        default_rest_seconds INTEGER NOT NULL DEFAULT 120,
        load_increment_kg REAL NOT NULL DEFAULT 2.5,
        max_load_kg REAL,
        consent_version TEXT,
        consent_at TEXT,
        updated_at TEXT NOT NULL
      );

      -- Server-side replicated records for the opt-in local sync demo.
      CREATE TABLE IF NOT EXISTS sync_records (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        change_seq INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (entity_type, entity_id)
      );
      CREATE INDEX IF NOT EXISTS idx_sync_records_seq ON sync_records(change_seq);

      CREATE TABLE IF NOT EXISTS sync_idempotency (
        idempotency_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        acknowledged_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_changes (
        change_seq INTEGER PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
        revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sync_changes_entity ON sync_changes(entity_type, entity_id);

      CREATE TABLE IF NOT EXISTS sync_tombstones (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        deleted_at TEXT NOT NULL,
        change_seq INTEGER NOT NULL,
        PRIMARY KEY (entity_type, entity_id)
      );
      CREATE INDEX IF NOT EXISTS idx_sync_tombstones_seq ON sync_tombstones(change_seq);

      CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY,
        set_id TEXT NOT NULL,
        mime TEXT NOT NULL CHECK (mime IN ('video/mp4','video/quicktime')),
        byte_size INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_media_set ON media(set_id);

      -- Minimal audit of coach requests (question content is not stored by default).
      CREATE TABLE IF NOT EXISTS coach_audit (
        request_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        ok INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
];

export function openDatabase(dbPath: string): Db {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version),
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const run = db.transaction(() => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date().toISOString(),
      );
    });
    run();
  }
}

export function schemaVersion(db: Db): number {
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null } | undefined;
  return row?.v ?? 0;
}
