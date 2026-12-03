import { AdminDevicesRequestSchema } from "@/lib/laundry/schemas";
import type { AdminDevicesResponse, MachineKind } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { applyLayoutEdit } from "@/lib/server/layout";
import { adminLayout, fetchMissingNames, replaceLayout, smartThingsMachines, usageLog } from "@/lib/server/poller";
import { knownMachines } from "@/lib/server/recorder";
import { apiError, json, readJsonBody } from "@/lib/server/responses";

const devicesResponse = () => json<AdminDevicesResponse>({ slots: adminLayout(), smartThings: smartThingsMachines() });

/** The machine list with each machine's SmartThings link, and the machines the token can link. Admin only. */
export async function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  await fetchMissingNames();

  return devicesResponse();
}

/** Replaces the machine list: added, removed, renamed, reordered, relinked or put under maintenance. Admin only. */
export async function PUT(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const body = await readJsonBody(request, AdminDevicesRequestSchema);

  if (!body) return apiError("BAD_DEVICES", "기기 이름은 1–8자로 적어 주세요.", 400);

  const db = usageLog();
  const logged: Record<MachineKind, number[]> = { washer: [], dryer: [] };

  for (const machine of db ? knownMachines(db) : []) logged[machine.kind].push(machine.number);

  const edit = applyLayoutEdit(body, adminLayout(), smartThingsMachines(), logged);

  if (!edit.ok) return apiError("BAD_DEVICES", edit.message, 400);

  replaceLayout(edit.slots);

  return devicesResponse();
}
