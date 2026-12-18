import { AdminDevicesRequestSchema, DeviceRelabelSchema } from "@/lib/laundry/schemas";
import type { AdminDevicesResponse, MachineKind } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { DEVICE_ID_PATTERN } from "@/lib/server/devices";
import { guard } from "@/lib/server/guard";
import { applyLayoutEdit } from "@/lib/server/layout";
import {
  RelabelError,
  adminLayout,
  fetchMissingNames,
  relabelMachine,
  replaceLayout,
  smartThingsMachines,
  usageLog,
} from "@/lib/server/poller";
import { knownMachines } from "@/lib/server/recorder";
import { apiError, json, readJsonBody, upstreamErrorResponse } from "@/lib/server/responses";
import { UpstreamError } from "@/lib/server/smartthings";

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

/** Renames a machine in the SmartThings app, with an account allowed to (`w:devices` scope). Admin only. */
export async function PATCH(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const body = await readJsonBody(request, DeviceRelabelSchema);

  if (!body || !DEVICE_ID_PATTERN.test(body.deviceId)) return apiError("BAD_LABEL", "이름은 1–40자로 적어 주세요.", 400);

  try {
    await relabelMachine(body.deviceId, body.label);
  } catch (error) {
    if (error instanceof RelabelError)
      return error.code === "NOT_LISTED"
        ? apiError("NOT_LISTED", "이 기기를 읽는 계정의 토큰이 없어요. 계정을 다시 연결해 주세요.", 404)
        : apiError(
            "NO_WRITE_PERMISSION",
            "기기 이름을 바꿀 권한이 없어요. 토큰을 만들 때 기기 수정(w:devices) 권한을 켜거나, 삼성 계정으로 다시 로그인해 주세요.",
            403,
          );

    return upstreamErrorResponse(error instanceof UpstreamError ? error : new UpstreamError(503));
  }

  return devicesResponse();
}
