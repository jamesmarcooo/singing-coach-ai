import { describe, expect, test } from "vitest";
import { createMemoryMicSettings } from "../../../src/ui/mic-settings";

describe("createMemoryMicSettings", () => {
  test("returns undefined for unset keys and stores values", async () => {
    const s = createMemoryMicSettings();
    expect(await s.get("micDeviceId")).toBeUndefined();
    await s.set("micDeviceId", "abc");
    await s.set("noiseFloorDb", -60);
    expect(await s.get("micDeviceId")).toBe("abc");
    expect(await s.get("noiseFloorDb")).toBe(-60);
  });

  test("stores are independent", async () => {
    const a = createMemoryMicSettings();
    const b = createMemoryMicSettings();
    await a.set("noiseFloorDb", -50);
    expect(await b.get("noiseFloorDb")).toBeUndefined();
  });
});
