import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_TOKEN } from "@/lib/server/fake-smartthings";
import { isDemoToken, listMachines, readAllDevices, readMachineStatuses } from "@/lib/server/smartthings";

describe("demo token", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads pretend machines without calling Samsung", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const found = await listMachines(DEMO_TOKEN);

    expect(found).toHaveLength(20);
    expect(found.filter((machine) => machine.kind === "washer")).toHaveLength(10);

    const states = await readMachineStatuses(
      DEMO_TOKEN,
      found.slice(0, 8).map((machine, i) => ({ kind: machine.kind, id: (i % 4) + 1, deviceId: machine.deviceId })),
    );

    expect(states.map((state) => state.status)).toContain("offline");
    expect(states.every((state) => state.status !== "unavailable")).toBe(true);
    expect((await readAllDevices(DEMO_TOKEN)).size).toBe(20);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("is refused in production builds", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(isDemoToken(DEMO_TOKEN)).toBe(false);
  });
});
