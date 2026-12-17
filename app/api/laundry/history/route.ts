import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { MachineKindSchema, SlotIdSchema } from "@/lib/laundry/schemas";
import type { Cycle, MachineHistoryResponse } from "@/lib/laundry/types";
import { machineDevices, machineHistory, machineVersion } from "@/lib/server/cycles";
import { guard } from "@/lib/server/guard";
import { usageLog } from "@/lib/server/poller";
import { apiError, json } from "@/lib/server/responses";

/** How far back the pop-up looks for previous uses, and how many it lists (plus the current one). */
const HISTORY_DAYS = 30;
const HISTORY_LIMIT = 6;

/** A cached answer is reused while nothing was logged for that machine's devices since, for at most this long (the 30-day window moves on). */
const CACHE_MS = 60_000;

interface CachedHistory {
  version: string;
  at: number;
  cycles: Cycle[];
}

/** Per database, keyed by kind and slot id, which the query schema bounds to 2 × 99 entries. */
const caches = new WeakMap<DatabaseSync, Map<string, CachedHistory>>();

function cacheFor(db: DatabaseSync): Map<string, CachedHistory> {
  let cache = caches.get(db);

  if (!cache) caches.set(db, (cache = new Map()));

  return cache;
}

const QuerySchema = z.object({
  kind: MachineKindSchema,
  id: z.coerce.number().pipe(SlotIdSchema),
});

/**
 * One machine's latest uses with their timelines, for the dashboard's detail
 * pop-up, including machines that are no longer connected. Needs no sign-in, like the dashboard, and never contacts Samsung.
 */
export function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  const params = new URL(request.url).searchParams;
  const query = QuerySchema.safeParse({ kind: params.get("kind"), id: params.get("id") });

  if (!query.success) return apiError("DEVICE_NOT_FOUND", "기기를 찾지 못했어요.", 404);

  const db = usageLog();

  if (!db) return json<MachineHistoryResponse>({ cycles: [] });

  // Slot ids are unique per kind across areas, so kind and id name one machine.
  const key = `${query.data.kind}-${query.data.id}`;
  const now = Date.now();
  const devices = machineDevices(db, query.data);
  const version = machineVersion(db, devices);
  const cache = cacheFor(db);
  const cached = cache.get(key);

  if (cached && cached.version === version && now - cached.at < CACHE_MS) return json<MachineHistoryResponse>({ cycles: cached.cycles });

  const since = new Date(now - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const cycles = machineHistory(db, query.data, since, HISTORY_LIMIT, devices);

  cache.set(key, { version, at: now, cycles });

  return json<MachineHistoryResponse>({ cycles });
}
