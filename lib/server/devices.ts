import "server-only";
import { z } from "zod";
import { MAX_SLOT_ID } from "@/lib/laundry/machines";
import { MachineKindSchema } from "@/lib/laundry/schemas";

/** SmartThings device IDs are UUIDs. Anything else never reaches a request path. */
export const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A machine the poller reads, and the dashboard slot id its readings go to. */
export const DeviceEntrySchema = z.object({
  kind: MachineKindSchema,
  /** The dashboard slot id (1–99 per kind). */
  id: z.number().int().min(1).max(MAX_SLOT_ID),
  deviceId: z.string().regex(DEVICE_ID_PATTERN),
});

export type DeviceEntry = z.infer<typeof DeviceEntrySchema>;
