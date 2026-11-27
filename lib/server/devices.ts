import "server-only";
import { z } from "zod";
import { MACHINES_PER_KIND } from "@/lib/laundry/machines";
import { MachineKindSchema } from "@/lib/laundry/schemas";

/** SmartThings device IDs are UUIDs. Anything else never reaches a request path. */
export const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One discovered machine and the dashboard number it was given. Stored in the session. */
export const DeviceEntrySchema = z.object({
  kind: MachineKindSchema,
  /** Machine number shown on the dashboard (1–5). */
  id: z.number().int().min(1).max(MACHINES_PER_KIND),
  deviceId: z.string().regex(DEVICE_ID_PATTERN),
});

export type DeviceEntry = z.infer<typeof DeviceEntrySchema>;

/** At most this many machines are kept per session. */
export const MAX_MACHINES = MACHINES_PER_KIND * 2;
