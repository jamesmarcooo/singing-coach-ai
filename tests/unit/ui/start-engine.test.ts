import { describe, expect, it, vi } from "vitest";
import { MicError } from "../../../src/audio/types";
import type { Settings } from "../../../src/db/repo";
import {
  isOnFallbackMic,
  onFallbackChange,
  readSavedMic,
  startEngineWithSavedMic,
} from "../../../src/ui/start-engine";

function fakeEngine(fail: (deviceId: string | undefined) => Error | null = () => null) {
  const calls: (string | undefined)[] = [];
  const order: string[] = [];
  const engine = {
    start: vi.fn((opts?: { deviceId?: string }) => {
      calls.push(opts?.deviceId);
      order.push(`start:${opts?.deviceId ?? "default"}`);
      const err = fail(opts?.deviceId);
      return err ? Promise.reject(err) : Promise.resolve();
    }),
    setNoiseFloor: vi.fn((db: number) => {
      order.push(`floor:${db}`);
    }),
  };
  return { engine, calls, order };
}

describe("startEngineWithSavedMic", () => {
  it("opens the saved device synchronously, inside the caller's gesture", () => {
    const { engine, calls } = fakeEngine();
    const p = startEngineWithSavedMic(engine, { micDeviceId: "usb-mic" });
    // No await yet: start() must already have been called.
    expect(calls).toEqual(["usb-mic"]);
    return expect(p).resolves.toEqual({ fellBack: false });
  });

  it("opens the default mic when no device is saved", async () => {
    const { engine } = fakeEngine();
    await startEngineWithSavedMic(engine, {});
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(engine.start.mock.calls[0]![0]).toBeUndefined();
  });

  it("applies the saved noise floor through the engine (which caps it)", async () => {
    const { engine, order } = fakeEngine();
    await startEngineWithSavedMic(engine, { noiseFloorDb: -52 });
    expect(engine.setNoiseFloor).toHaveBeenCalledWith(-52);
    // Set before the start, so the first frames already use it (the engine keeps it across starts).
    expect(order).toEqual(["floor:-52", "start:default"]);
  });

  it("leaves the floor alone when none is saved", async () => {
    const { engine } = fakeEngine();
    await startEngineWithSavedMic(engine, { micDeviceId: "usb-mic" });
    expect(engine.setNoiseFloor).not.toHaveBeenCalled();
  });

  it("falls back to the default mic when the saved one has gone", async () => {
    const { engine, calls } = fakeEngine((id) => (id ? new MicError("no-device") : null));
    await expect(
      startEngineWithSavedMic(engine, { micDeviceId: "gone", noiseFloorDb: -65 }),
    ).resolves.toEqual({ fellBack: true });
    expect(calls).toEqual(["gone", undefined]);
    expect(engine.setNoiseFloor).toHaveBeenCalledWith(-65);
  });

  it("does not fall back for other mic errors", async () => {
    const { engine, calls } = fakeEngine(() => new MicError("denied"));
    await expect(startEngineWithSavedMic(engine, { micDeviceId: "usb-mic" })).rejects.toMatchObject(
      { kind: "denied" },
    );
    expect(calls).toEqual(["usb-mic"]);
  });

  it("passes on no-device when the default mic was already the one asked for", async () => {
    const { engine, calls } = fakeEngine(() => new MicError("no-device"));
    await expect(startEngineWithSavedMic(engine, {})).rejects.toMatchObject({ kind: "no-device" });
    expect(calls).toEqual([undefined]);
  });

  it("passes on the default mic's error after a fallback", async () => {
    const { engine, calls } = fakeEngine((id) => new MicError(id ? "no-device" : "denied"));
    await expect(startEngineWithSavedMic(engine, { micDeviceId: "gone" })).rejects.toMatchObject({
      kind: "denied",
    });
    expect(calls).toEqual(["gone", undefined]);
  });
});

describe("readSavedMic", () => {
  const store = (values: Settings, failing: (keyof Settings)[] = []) => ({
    get: <K extends keyof Settings>(key: K) =>
      failing.includes(key)
        ? Promise.reject(new Error("storage failed"))
        : Promise.resolve(values[key]),
  });

  it("reads the device and the noise floor", async () => {
    await expect(
      readSavedMic(store({ micDeviceId: "usb-mic", noiseFloorDb: -58, timbre: "pure" })),
    ).resolves.toEqual({ micDeviceId: "usb-mic", noiseFloorDb: -58 });
  });

  it("leaves out what isn't saved", async () => {
    await expect(readSavedMic(store({}))).resolves.toEqual({});
  });

  it("treats a failed read as nothing saved", async () => {
    await expect(
      readSavedMic(store({ micDeviceId: "usb-mic", noiseFloorDb: -58 }, ["micDeviceId"])),
    ).resolves.toEqual({ noiseFloorDb: -58 });
  });
});

describe("isOnFallbackMic", () => {
  const stream = (label: string) => ({ label }) as unknown as MediaStream;

  function engineWithStreams(failSaved: boolean) {
    const engine = {
      stream: null as MediaStream | null,
      start: vi.fn((opts?: { deviceId?: string }) => {
        if (opts?.deviceId && failSaved) return Promise.reject(new MicError("no-device"));
        engine.stream = stream(opts?.deviceId ?? "default");
        return Promise.resolve();
      }),
      setNoiseFloor: vi.fn(),
    };
    return engine;
  }

  it("is true while the engine runs on the fallback mic, and tells listeners", async () => {
    const engine = engineWithStreams(true);
    const changed = vi.fn();
    const off = onFallbackChange(changed);
    await startEngineWithSavedMic(engine, { micDeviceId: "gone" });
    expect(isOnFallbackMic(engine)).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    off();
    // Stopped: no stream.
    engine.stream = null;
    expect(isOnFallbackMic(engine)).toBe(false);
  });

  it("is false after a start on the saved mic, or a start made another way", async () => {
    const engine = engineWithStreams(true);
    await startEngineWithSavedMic(engine, { micDeviceId: "gone" });
    // Started again directly (e.g. the mic check): a different stream.
    engine.stream = stream("picked");
    expect(isOnFallbackMic(engine)).toBe(false);

    const ok = engineWithStreams(false);
    await startEngineWithSavedMic(ok, { micDeviceId: "usb-mic" });
    expect(isOnFallbackMic(ok)).toBe(false);
  });
});
