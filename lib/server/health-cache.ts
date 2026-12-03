import "server-only";
import type { DeviceHealth } from "./smartthings";

// SmartThings limits device requests per device per minute, so health is checked
// at most once a minute per device instead of on every poll. It is keyed by device
// only: health is not sensitive, and a token that can't read the device still
// fails its own status request.

/** How long one health reading is reused for a device. */
export const HEALTH_TTL_MS = 60_000;
const MAX_ENTRIES = 100;

type HealthEntry = { health: Promise<DeviceHealth | null>; until: number };

declare global {
  // On globalThis so every route bundle and the poller share one cache.
  var __laundryHealthCache: Map<string, HealthEntry> | undefined;
}

const healthCache = (globalThis.__laundryHealthCache ??= new Map());

/** Returns the device's health from the last minute, or calls `read`. A failed read (null) is also reused. */
export function cachedHealth(deviceId: string, read: () => Promise<DeviceHealth | null>): Promise<DeviceHealth | null> {
  const now = Date.now();
  const entry = healthCache.get(deviceId);

  if (entry && entry.until >= now) return entry.health;

  if (healthCache.size > MAX_ENTRIES) healthCache.clear();

  const health = read();
  healthCache.set(deviceId, { health, until: now + HEALTH_TTL_MS });

  return health;
}

/** Test helper. */
export function clearHealthCache() {
  healthCache.clear();
}
