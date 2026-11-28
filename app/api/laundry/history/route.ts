import { z } from "zod";
import { AREAS, MACHINES_PER_KIND, areaOf } from "@/lib/laundry/machines";
import { MachineKindSchema } from "@/lib/laundry/schemas";
import type { MachineHistoryResponse } from "@/lib/laundry/types";
import { machineHistory } from "@/lib/server/cycles";
import { guard } from "@/lib/server/guard";
import { usageLog } from "@/lib/server/poller";
import { apiError, json } from "@/lib/server/responses";

/** How far back the pop-up looks for previous uses, and how many it lists (plus the current one). */
const HISTORY_DAYS = 30;
const HISTORY_LIMIT = 6;

const AREA_NAMES = AREAS.map((area) => area.name);

const QuerySchema = z.object({
  area: z.enum(AREA_NAMES),
  kind: MachineKindSchema,
  id: z.coerce.number().int().min(1).max(MACHINES_PER_KIND),
});

/**
 * One machine's latest uses with their timelines, for the dashboard's detail
 * pop-up, including machines that are no longer connected. Needs no sign-in, like the dashboard, and never contacts Samsung.
 */
export function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  const params = new URL(request.url).searchParams;
  const query = QuerySchema.safeParse({ area: params.get("area"), kind: params.get("kind"), id: params.get("id") });

  if (!query.success) return apiError("DEVICE_NOT_FOUND", "기기를 찾지 못했어요.", 404);

  const db = usageLog();
  const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { area, kind, id } = query.data;

  // The log doesn't record areas; a machine's area comes from areaOf, so another area's same number has no history.
  if (!db || areaOf({ kind, id }) !== area) return json<MachineHistoryResponse>({ cycles: [] });

  return json<MachineHistoryResponse>({ cycles: machineHistory(db, { kind, id }, since, HISTORY_LIMIT) });
}
