import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { format, stripVTControlCharacters } from "node:util";
import { z } from "zod";
import type { BrowserError, LoggedError } from "@/lib/laundry/types";
import { LoggedErrorSchema } from "@/lib/laundry/schemas";

/**
 * The admin's error log: everything the server prints with `console.error`, and the
 * errors visitors' browsers report. The same error again only raises its count, so a
 * failure repeated every poll stays one line.
 */

/** Errors not seen for this long are deleted. */
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Different errors kept per source, so a flood from browsers can't push out the server's. */
export const MAX_ERRORS_PER_SOURCE = 200;

const MAX_MESSAGE = 300;
const MAX_DETAIL = 4000;

/**
 * Creates the table. Kept out of the numbered migrations in db.ts, so it doesn't matter
 * which of those a database already had when this was released.
 */
export function createErrorLog(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS error_log (
      id        INTEGER PRIMARY KEY,
      source    TEXT NOT NULL CHECK (source IN ('server', 'browser')),
      message   TEXT NOT NULL,
      origin    TEXT NOT NULL,
      detail    TEXT NOT NULL,
      page      TEXT,
      browser   TEXT,
      count     INTEGER NOT NULL DEFAULT 1,
      first_at  TEXT NOT NULL,
      last_at   TEXT NOT NULL,
      UNIQUE (source, message, origin)
    )
  `);
}

interface NewError {
  source: LoggedError["source"];
  /** The whole error as text: its first line is the message, the rest (the stack) the detail. */
  text: string;
  page?: string | null;
  browser?: string | null;
}

export function recordError(db: DatabaseSync, { source, text, page = null, browser = null }: NewError, now = Date.now()) {
  const [first = "", ...rest] = text.trim().split("\n");
  const message = first.slice(0, MAX_MESSAGE) || "(no message)";
  const detail = rest.join("\n").slice(0, MAX_DETAIL);
  // The same message thrown from another place is another error.
  const origin = (rest.find((line) => /^\s*at |@/.test(line)) ?? "").trim().slice(0, MAX_MESSAGE);
  const at = new Date(now).toISOString();

  db.prepare(
    `INSERT INTO error_log (source, message, origin, detail, page, browser, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source, message, origin) DO UPDATE SET count = count + 1, last_at = excluded.last_at,
       detail = excluded.detail, page = excluded.page, browser = excluded.browser`,
  ).run(source, message, origin, detail, page, browser, at, at);

  db.prepare("DELETE FROM error_log WHERE last_at < ?").run(new Date(now - RETENTION_MS).toISOString());
  db.prepare(
    `DELETE FROM error_log WHERE source = ? AND id NOT IN
       (SELECT id FROM error_log WHERE source = ? ORDER BY last_at DESC, id DESC LIMIT ?)`,
  ).run(source, source, MAX_ERRORS_PER_SOURCE);
}

export function recordBrowserError(db: DatabaseSync, error: BrowserError, browser: string | null) {
  recordError(db, {
    source: "browser",
    text: `${error.message.replaceAll("\n", " ")}\n${error.stack}`,
    page: error.page,
    browser: browser?.slice(0, MAX_MESSAGE) ?? null,
  });
}

/** Every logged error, the latest first. */
export function loggedErrors(db: DatabaseSync): LoggedError[] {
  return z.array(LoggedErrorSchema).parse(
    db
      .prepare(
        `SELECT id, source, message, detail, page, browser, count, first_at AS firstAt, last_at AS lastAt
         FROM error_log ORDER BY last_at DESC, id DESC`,
      )
      .all(),
  );
}

export function clearErrors(db: DatabaseSync) {
  db.exec("DELETE FROM error_log");
}

type ConsoleError = typeof console.error;

declare global {
  // The console.error in use before ours, so installing twice (a dev-server reload) doesn't stack.
  var __laundryConsoleError: ConsoleError | undefined;
}

/**
 * Also records everything printed with `console.error`: this app's own messages and the
 * errors Next.js prints for a request that failed. `openLog` gives the database, or null
 * while it isn't open.
 */
export function captureConsoleErrors(openLog: () => DatabaseSync | null) {
  const print = (globalThis.__laundryConsoleError ??= console.error);

  console.error = (...args: Parameters<ConsoleError>) => {
    print(...args);

    try {
      const db = openLog();
      const text = stripVTControlCharacters(format(...args)).replace(/^\s*(⨯|\[laundry\])\s*/, "");

      // Node prints its own warnings (deprecated, experimental) here too; those aren't errors.
      if (db && !/^\(node:\d+\)/.test(text)) recordError(db, { source: "server", text });
    } catch {
      // Already printed above; a log that can't be written must not break what was being reported.
    }
  };
}

/** Test helper. Puts the original console.error back. */
export function releaseConsoleErrors() {
  if (globalThis.__laundryConsoleError) console.error = globalThis.__laundryConsoleError;

  globalThis.__laundryConsoleError = undefined;
}
