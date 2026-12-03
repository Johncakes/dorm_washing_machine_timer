import "server-only";

/**
 * The public address link previews point at (og:image must be absolute): LAUNDRY_PUBLIC_URL,
 * else https:// plus the first LAUNDRY_ALLOWED_HOSTS name, else none. Read at build time.
 */
export function publicUrl(): URL | undefined {
  const host = process.env.LAUNDRY_ALLOWED_HOSTS?.split(",")[0]?.trim();
  const value = process.env.LAUNDRY_PUBLIC_URL?.trim() || (host ? `https://${host}` : "");

  try {
    return value ? new URL(value) : undefined;
  } catch {
    return undefined;
  }
}
