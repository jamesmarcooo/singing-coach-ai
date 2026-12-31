import { describe, expect, it } from "vitest";
import { DbError } from "../../../src/db/client";
import { en } from "../../../src/ui/i18n/en";
import { openErrorMessage } from "../../../src/ui/RepoProvider";

describe("RepoProvider openErrorMessage", () => {
  it.each(["init-failed", "init-timeout"] as const)("shows the locked screen for %s", (code) => {
    expect(openErrorMessage(new DbError(code, "x"))).toBe(en.dbLocked);
  });

  it("shows the generic screen for anything else", () => {
    expect(openErrorMessage(new DbError("query-failed", "x"))).toBe(en.dbError);
    expect(openErrorMessage(new Error("x"))).toBe(en.dbError);
  });
});
