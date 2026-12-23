/** Types shared by the API routes and the dashboard UI. API types are derived from `schemas.ts`. */
import type { z } from "zod";
import type {
  AccountRemoveSchema,
  AccountRenameSchema,
  AccountStatusSchema,
  AdminDevicesRequestSchema,
  AdminDevicesResponseSchema,
  AdminSlotSchema,
  DeviceRelabelSchema,
  LayoutSlotSchema,
  ListedMachineSchema,
  SmartThingsMachineSchema,
  AdminSessionResponseSchema,
  BrowserErrorSchema,
  ErrorLogResponseSchema,
  LoggedErrorSchema,
  ApiErrorSchema,
  DoorStateSchema,
  CycleEventSchema,
  CycleSchema,
  LiveMachineStateSchema,
  LiveResponseSchema,
  LoginRequestSchema,
  MachineHistoryResponseSchema,
  MachineKindSchema,
  MachineStatusSchema,
  OutageSchema,
  PollerStatusSchema,
  PushConfigResponseSchema,
  AdminPushRequestSchema,
  AdminPushStateResponseSchema,
  PushMachineSchema,
  PushRequestSchema,
  PushStateResponseSchema,
  PushSubscriptionSchema,
} from "./schemas";

export type MachineKind = z.infer<typeof MachineKindSchema>;

export type MachineStatus = z.infer<typeof MachineStatusSchema>;

export type DoorState = z.infer<typeof DoorStateSchema>;

/** A machine as the dashboard draws it: demo data, an unconnected slot, or a live reading. */
export interface Machine {
  id: number;
  /** What the card calls it; the id when unset. */
  name?: string;
  /** An admin marked it as under maintenance. */
  maintenance?: boolean;
  status: MachineStatus;
  /** Minutes left, as reported by the device. Only set while running. */
  remaining?: number | null;
  /** Minutes the current cycle gained in its latest extension, if any. */
  extendedMinutes?: number;
  /** Minutes the current cycle has gained across all extensions, if any. */
  extendedTotalMinutes?: number;
  /** Total cycle length in minutes, if the device reports it. */
  total?: number | null;
  /** 0–100. */
  progress?: number | null;
  course?: string;
  /** True when the value came from SmartThings rather than demo data. */
  live?: boolean;
  /** When this service last asked Samsung. */
  checkedAt?: string;
  /** When Samsung last recorded the device attribute. */
  updatedAt?: string | null;
  /** Door sensor reading, if the device reports one. */
  door?: DoorState | null;
  /** True when the door has stayed closed since the machine stopped: laundry is probably still inside. */
  unopenedSinceStop?: boolean | null;
}

export type LiveMachineState = z.infer<typeof LiveMachineStateSchema>;

export type ApiError = z.infer<typeof ApiErrorSchema>;

export type ApiErrorCode = ApiError["code"];

export type LiveResponse = z.infer<typeof LiveResponseSchema>;

export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export type AdminSessionResponse = z.infer<typeof AdminSessionResponseSchema>;

export type AccountRename = z.infer<typeof AccountRenameSchema>;

export type AccountRemove = z.infer<typeof AccountRemoveSchema>;

export type AccountStatus = z.infer<typeof AccountStatusSchema>;

export type CycleEvent = z.infer<typeof CycleEventSchema>;

export type Cycle = z.infer<typeof CycleSchema>;

export type Outage = z.infer<typeof OutageSchema>;

export type PollerStatus = z.infer<typeof PollerStatusSchema>;

export type LayoutSlot = z.infer<typeof LayoutSlotSchema>;

export type AdminSlot = z.infer<typeof AdminSlotSchema>;

export type SmartThingsMachine = z.infer<typeof SmartThingsMachineSchema>;

export type ListedMachine = z.infer<typeof ListedMachineSchema>;

export type AdminDevicesResponse = z.infer<typeof AdminDevicesResponseSchema>;

export type AdminDevicesRequest = z.infer<typeof AdminDevicesRequestSchema>;

export type DeviceRelabel = z.infer<typeof DeviceRelabelSchema>;

export type BrowserError = z.infer<typeof BrowserErrorSchema>;

export type LoggedError = z.infer<typeof LoggedErrorSchema>;

export type ErrorLogResponse = z.infer<typeof ErrorLogResponseSchema>;

export type MachineHistoryResponse = z.infer<typeof MachineHistoryResponseSchema>;

export type PushSubscriptionJson = z.infer<typeof PushSubscriptionSchema>;

export type PushMachine = z.infer<typeof PushMachineSchema>;

export type PushRequest = z.infer<typeof PushRequestSchema>;

export type PushStateResponse = z.infer<typeof PushStateResponseSchema>;

export type PushConfigResponse = z.infer<typeof PushConfigResponseSchema>;

export type AdminPushRequest = z.infer<typeof AdminPushRequestSchema>;

export type AdminPushStateResponse = z.infer<typeof AdminPushStateResponseSchema>;

export const POLL_INTERVAL_MS = 10_000;
