import type { AdminSessionResponse } from "@/lib/laundry/types";
import { clearedAdminCookie } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { json } from "@/lib/server/responses";

/** Signs this browser out. The poller keeps its token. */
export function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  return json<AdminSessionResponse>({ admin: false }, 200, { "Set-Cookie": clearedAdminCookie(ctx.secure) });
}
