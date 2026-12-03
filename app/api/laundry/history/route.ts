import { z } from "zod";
import { MachineKindSchema, SlotIdSchema } from "@/lib/laundry/schemas";
import type { MachineHistoryResponse } from "@/lib/laundry/types";
import { machineHistory } from "@/lib/server/cycles";
import { guard } from "@/lib/server/guard";
import { usageLog } from "@/lib/server/poller";
import { apiError, json } from "@/lib/server/responses";

/** How far back the pop-up looks for previous uses, and how many it lists (plus the current one). */
const HISTORY_DAYS = 30;
const HISTORY_LIMIT = 6;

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
  const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();

  if (!db) return json<MachineHistoryResponse>({ cycles: [] });

  // Slot ids are unique per kind across areas, so kind and id name one machine.
  return json<MachineHistoryResponse>({ cycles: machineHistory(db, query.data, since, HISTORY_LIMIT) });
}
