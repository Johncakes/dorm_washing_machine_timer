import "server-only";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { createErrorLog } from "./error-log";

/**
 * The usage log: a SQLite file on the server.
 *
 * - `attribute_state` holds the last value seen for every logged attribute, so each
 *   poll can tell what changed.
 * - `attribute_changes` gets one row per change, never one per poll.
 * - `outages` records stretches with no data (no token, Samsung errors, server down),
 *   so the log can say "no data from X to Y" instead of leaving a silent gap.
 * - `machines` maps Samsung device IDs to the number shown on the dashboard.
 * - `meta` holds small server values, such as the last good poll time.
 * - `push_subscriptions` lists browsers waiting for one notification when a machine
 *   finishes. A row is removed once its notification goes out.
 * - `slots` is the admin-edited machine list: each dashboard machine with its area,
 *   name, order, maintenance flag and the SmartThings device it reads.
 * - `accounts` lists the SmartThings accounts the server reads with: a name, the
 *   encrypted token (null once it expired), and the machines it found.
 * - `admin_push` lists the browsers the admin turned alerts on in (Offline, expired token).
 * - `error_log` holds the errors for the admin's error page (see error-log.ts).
 */
const MIGRATIONS = [
  `
  CREATE TABLE machines (
    device_id   TEXT PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('washer', 'dryer')),
    number      INTEGER NOT NULL,
    first_seen  TEXT NOT NULL,
    last_seen   TEXT NOT NULL
  );

  CREATE TABLE attribute_state (
    device_id   TEXT NOT NULL,
    component   TEXT NOT NULL,
    capability  TEXT NOT NULL,
    attribute   TEXT NOT NULL,
    value       TEXT NOT NULL,
    samsung_at  TEXT,
    PRIMARY KEY (device_id, component, capability, attribute)
  ) WITHOUT ROWID;

  CREATE TABLE attribute_changes (
    id          INTEGER PRIMARY KEY,
    device_id   TEXT NOT NULL,
    component   TEXT NOT NULL,
    capability  TEXT NOT NULL,
    attribute   TEXT NOT NULL,
    value       TEXT NOT NULL,
    unit        TEXT,
    samsung_at  TEXT,
    observed_at TEXT NOT NULL
  );

  CREATE INDEX attribute_changes_by_device ON attribute_changes (device_id, observed_at);

  CREATE TABLE outages (
    id          INTEGER PRIMARY KEY,
    started_at  TEXT NOT NULL,
    ended_at    TEXT,
    reason      TEXT NOT NULL
  );

  CREATE TABLE meta (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL
  ) WITHOUT ROWID;
  `,
  `
  CREATE TABLE push_subscriptions (
    endpoint    TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('washer', 'dryer')),
    number      INTEGER NOT NULL,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (endpoint, kind, number)
  ) WITHOUT ROWID;

  CREATE INDEX push_subscriptions_by_machine ON push_subscriptions (kind, number);
  `,
  `
  CREATE TABLE slots (
    kind        TEXT NOT NULL CHECK (kind IN ('washer', 'dryer')),
    id          INTEGER NOT NULL,
    area        TEXT NOT NULL,
    position    INTEGER NOT NULL,
    name        TEXT NOT NULL,
    device_id   TEXT,
    maintenance INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, id)
  ) WITHOUT ROWID;
  `,
  // One row per SmartThings account. The single token kept in meta before becomes account 1.
  `
  CREATE TABLE accounts (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL,
    token         TEXT,
    token_set_at  TEXT,
    machines      TEXT NOT NULL DEFAULT '[]'
  );

  INSERT INTO accounts (id, name, token, token_set_at, machines)
  SELECT 1, '계정 1',
         (SELECT value FROM meta WHERE key = 'token'),
         (SELECT value FROM meta WHERE key = 'token_set_at'),
         COALESCE((SELECT value FROM meta WHERE key = 'smartthings'), (SELECT value FROM meta WHERE key = 'devices'), '[]')
  WHERE EXISTS (SELECT 1 FROM meta WHERE key IN ('token', 'smartthings', 'devices'));

  DELETE FROM meta WHERE key IN ('token', 'token_set_at', 'smartthings', 'devices');
  `,
  // Accounts connected by signing in to Samsung keep their refresh token and installed-app id here, encrypted.
  `
  ALTER TABLE accounts ADD COLUMN oauth TEXT;
  `,
  `
  CREATE TABLE admin_push (
    endpoint    TEXT PRIMARY KEY,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TEXT NOT NULL
  ) WITHOUT ROWID;
  `,
];

/** Applies any migrations the file hasn't had yet, tracked in `PRAGMA user_version`. */
export function migrate(db: DatabaseSync) {
  const version = z
    .object({ user_version: z.number() })
    .catch({ user_version: 0 })
    .parse(db.prepare("PRAGMA user_version").get()).user_version;

  for (let next = version; next < MIGRATIONS.length; next++) {
    db.exec("BEGIN");

    try {
      db.exec(MIGRATIONS[next] ?? "");
      db.exec(`PRAGMA user_version = ${next + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

/** Opens (creating if needed) and migrates a database. `:memory:` gives a throwaway one for tests. */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);

  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  migrate(db);
  createErrorLog(db);

  return db;
}

/** LAUNDRY_DB_PATH, or `data/laundry.db` in the project directory. */
// The path is only known at runtime, so the build shouldn't try to trace it.
export const databasePath = () => resolve(/* turbopackIgnore: true */ process.env.LAUNDRY_DB_PATH || "data/laundry.db");

const MetaRowSchema = z.object({ value: z.string() });

export function readMeta(db: DatabaseSync, key: string): string | null {
  const row = MetaRowSchema.safeParse(db.prepare("SELECT value FROM meta WHERE key = ?").get(key));

  return row.success ? row.data.value : null;
}

export function writeMeta(db: DatabaseSync, key: string, value: string | null) {
  if (value === null) db.prepare("DELETE FROM meta WHERE key = ?").run(key);
  else db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
}
