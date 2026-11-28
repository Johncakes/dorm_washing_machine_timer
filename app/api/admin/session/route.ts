import type { AdminSessionResponse } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { json } from "@/lib/server/responses";

/** Whether this browser is signed in as admin. */
export async function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  return json<AdminSessionResponse>({ admin: await isAdmin(request, ctx) });
}
