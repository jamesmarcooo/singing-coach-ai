import { describe, expect, it } from "vitest";
import { MicError, toMicError } from "../../../src/audio/types";

describe("toMicError", () => {
  it.each([
    ["NotAllowedError", "denied"],
    ["NotFoundError", "no-device"],
    ["OverconstrainedError", "no-device"],
    ["NotReadableError", "unknown"],
    ["AbortError", "unknown"],
    ["SecurityError", "unknown"],
  ] as const)("maps %s to %s", (name, kind) => {
    const cause = new DOMException("x", name);
    const err = toMicError(cause);
    expect(err).toBeInstanceOf(MicError);
    expect(err).toBeInstanceOf(Error);
    expect(err.kind).toBe(kind);
    expect(err.cause).toBe(cause);
  });

  it("maps plain errors and non-errors to unknown", () => {
    expect(toMicError(new TypeError("boom")).kind).toBe("unknown");
    expect(toMicError("nope").kind).toBe("unknown");
    expect(toMicError(undefined).kind).toBe("unknown");
  });

  it("passes an existing MicError through unchanged", () => {
    const original = new MicError("denied");
    expect(toMicError(original)).toBe(original);
  });
});
