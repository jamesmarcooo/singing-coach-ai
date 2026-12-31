import { describe, expect, it } from "vitest";
import { createMuteWindows } from "../../../src/audio/mute-windows";

describe("createMuteWindows", () => {
  it("passes frames outside every window", () => {
    const m = createMuteWindows();
    expect(m.check(1)).toBe("pass");
    m.add(2, 3);
    expect(m.check(1.5)).toBe("pass");
  });

  it("mutes [from, to] inclusive and flags only the first muted frame", () => {
    const m = createMuteWindows();
    m.add(2, 3);
    expect(m.check(2)).toBe("first");
    expect(m.check(2.5)).toBe("muted");
    expect(m.check(3)).toBe("muted");
    expect(m.check(3.001)).toBe("pass");
  });

  it("flags the first muted frame of each window", () => {
    const m = createMuteWindows();
    m.add(1, 2);
    m.add(3, 4);
    expect(m.check(1.5)).toBe("first");
    expect(m.check(2.5)).toBe("pass");
    expect(m.check(3.5)).toBe("first");
    expect(m.check(3.6)).toBe("muted");
  });

  it("drops expired windows so the list stays short", () => {
    const m = createMuteWindows();
    for (let i = 0; i < 50; i++) m.add(i, i + 0.5);
    expect(m.size).toBe(50);
    m.check(100);
    expect(m.size).toBe(0);
  });

  it("clear() forgets every window", () => {
    const m = createMuteWindows();
    m.add(1, 2);
    m.clear();
    expect(m.check(1.5)).toBe("pass");
    expect(m.size).toBe(0);
  });

  it("ignores a window that ends before it starts", () => {
    const m = createMuteWindows();
    m.add(3, 2);
    expect(m.check(2.5)).toBe("pass");
    expect(m.size).toBe(0);
  });
});
