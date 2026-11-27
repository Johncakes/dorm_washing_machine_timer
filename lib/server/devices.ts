import "server-only";
import type { MachineKind } from "@/lib/laundry/types";

export interface DeviceEntry {
  kind: MachineKind;
  /** Machine number shown on the dashboard (1–5). */
  id: number;
  /** SmartThings device ID, from `GET https://api.smartthings.com/v1/devices`. */
  deviceId: string;
}

/**
 * Machines connected to SmartThings. Add one line per machine once it is registered
 * to the same Samsung account as the token. Machines left out show as "unknown".
 */
export const DEVICES: readonly DeviceEntry[] = [
  { kind: "washer", id: 5, deviceId: "0b3ccce9-6d58-fbc3-52ab-5dae2abb1ff4" },
  // { kind: "washer", id: 1, deviceId: "..." },
  // { kind: "dryer", id: 1, deviceId: "..." },
];
