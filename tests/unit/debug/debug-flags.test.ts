import { describe, expect, it } from "vitest";
import { debugSeed, isDebugMode, isFastMode } from "../../../src/debug";

describe("isDebugMode", () => {
  it("is true only with debug=1", () => {
    expect(isDebugMode("?debug=1")).toBe(true);
    expect(isDebugMode("?debug=0")).toBe(false);
    expect(isDebugMode("")).toBe(false);
  });
});

describe("isFastMode", () => {
  it("is true only with both debug=1 and fast=1", () => {
    expect(isFastMode("?debug=1&fast=1")).toBe(true);
    expect(isFastMode("?fast=1&debug=1")).toBe(true);
  });

  it("is false without debug=1 or without fast=1", () => {
    expect(isFastMode("?fast=1")).toBe(false);
    expect(isFastMode("?debug=1")).toBe(false);
    expect(isFastMode("?debug=1&fast=0")).toBe(false);
    expect(isFastMode("?debug=0&fast=1")).toBe(false);
    expect(isFastMode("")).toBe(false);
  });
});

describe("debugSeed", () => {
  it("returns the seed with debug=1", () => {
    expect(debugSeed("?debug=1&seed=42")).toBe(42);
    expect(debugSeed("?seed=0&debug=1")).toBe(0);
  });

  it("is null without debug=1", () => {
    expect(debugSeed("?seed=42")).toBeNull();
  });

  it("is null when the seed is missing or not a whole number", () => {
    expect(debugSeed("?debug=1")).toBeNull();
    expect(debugSeed("?debug=1&seed=")).toBeNull();
    expect(debugSeed("?debug=1&seed=abc")).toBeNull();
    expect(debugSeed("?debug=1&seed=1.5")).toBeNull();
    expect(debugSeed("?debug=1&seed=12abc")).toBeNull();
  });
});
