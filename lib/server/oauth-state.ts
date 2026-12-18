import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { openText, sealText } from "./crypto";

/**
 * The sign-in round trip to Samsung. The admin cookie is SameSite=Strict, so it
 * doesn't come back on Samsung's redirect; instead /connect, which only an admin
 * can open, sets this short-lived encrypted cookie, and /callback accepts the
 * code only with it and the matching `state`.
 */

const COOKIE = "laundry_oauth";
const PURPOSE = "laundry-oauth-state/v1";
const MAX_AGE_SECONDS = 10 * 60;

/** Where the admin started the sign-in, so they come back there: the dashboard, or /admin when left out. */
export const SignInFromSchema = z.enum(["board"]);

export type SignInFrom = z.infer<typeof SignInFromSchema>;

const StateSchema = z.object({
  state: z.string(),
  accountId: z.number().int().positive().optional(),
  from: SignInFromSchema.optional(),
  until: z.number(),
});

export type SignInState = z.infer<typeof StateSchema>;

export async function signInCookie(
  key: string,
  secure: boolean,
  accountId: number | undefined,
  from: SignInFrom | undefined,
  now = Date.now(),
): Promise<{ state: string; cookie: string }> {
  const state = randomBytes(24).toString("base64url");
  const sealed = await sealText(JSON.stringify({ state, accountId, from, until: now + MAX_AGE_SECONDS * 1000 }), key, PURPOSE);

  // Lax, so the cookie comes back on Samsung's top-level redirect.
  const cookie = `${COOKIE}=${sealed}; Path=/api/smartthings; HttpOnly;${secure ? " Secure;" : ""} SameSite=Lax; Max-Age=${MAX_AGE_SECONDS}`;

  return { state, cookie };
}

export const clearedSignInCookie = (secure: boolean) =>
  `${COOKIE}=; Path=/api/smartthings; HttpOnly;${secure ? " Secure;" : ""} SameSite=Lax; Max-Age=0`;

/** The pending sign-in, if the cookie is ours, unexpired and its state matches. */
export async function openSignIn(request: Request, key: string, state: string | null, now = Date.now()): Promise<SignInState | null> {
  const value = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);

  if (!value || !state) return null;

  const opened = await openText(value, key, PURPOSE);

  if (!opened) return null;

  const parsed = StateSchema.safeParse(JSON.parse(opened));

  if (!parsed.success || parsed.data.until < now || parsed.data.state !== state) return null;

  return parsed.data;
}
