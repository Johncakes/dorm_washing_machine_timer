import "server-only";
import { z } from "zod";
import { isValidSessionKey, openText, sealText } from "./crypto";
import { DeviceEntrySchema, MAX_MACHINES } from "./devices";

/** Session stored, encrypted, in the browser cookie. */
const SessionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  token: z.string(),
  /** Machines found when this session connected, with their dashboard numbers. */
  machines: z.array(DeviceEntrySchema).min(1).max(MAX_MACHINES),
  expiresAt: z.number(),
});

export type Session = z.infer<typeof SessionSchema>;

export const SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;

// Secure (https) requests get the stricter __Host- cookie. Plain http://localhost
// cannot set Secure cookies in every browser, so it falls back to a normal name.
const SECURE_COOKIE = "__Host-laundry-session";
const PLAIN_COOKIE = "laundry-session";

// Binds ciphertexts to this purpose so they can't be replayed as another kind of value.
// v3 stores the discovered machines, so older cookies no longer open.
const PURPOSE = "laundry-session/v3";
const MAX_COOKIE_LENGTH = 3800;

export { isValidSessionKey };

export function sealSession(session: Session, secret: string): Promise<string> {
  return sealText(JSON.stringify(session), secret, PURPOSE);
}

/** Returns the session only if it decrypts, belongs to `userId`, and hasn't expired. */
export async function openSession(value: string | undefined, secret: string, userId: string, now = Date.now()): Promise<Session | null> {
  if (!value || value.length > MAX_COOKIE_LENGTH) return null;

  const plain = await openText(value, secret, PURPOSE);

  if (plain === null) return null;

  try {
    const parsed = SessionSchema.safeParse(JSON.parse(plain));

    if (!parsed.success) return null;

    const session = parsed.data;
    const valid = session.userId === userId && session.expiresAt > now;

    return valid ? session : null;
  } catch {
    return null;
  }
}

const cookieName = (secure: boolean) => (secure ? SECURE_COOKIE : PLAIN_COOKIE);
const cookieAttributes = (secure: boolean) => `Path=/; HttpOnly;${secure ? " Secure;" : ""} SameSite=Strict`;

export function sessionCookie(value: string, secure: boolean): string {
  return `${cookieName(secure)}=${value}; ${cookieAttributes(secure)}; Max-Age=${SESSION_MAX_AGE_SECONDS}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return `${cookieName(secure)}=; ${cookieAttributes(secure)}; Max-Age=0`;
}

export function readSessionCookie(request: Request, secure: boolean): string | undefined {
  const prefix = `${cookieName(secure)}=`;

  return (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

/** Decrypts the session cookie on `request`, or returns null if there is no valid session. */
export function loadSession(request: Request, ctx: { secure: boolean; sessionKey: string; userId: string }): Promise<Session | null> {
  return openSession(readSessionCookie(request, ctx.secure), ctx.sessionKey, ctx.userId);
}
