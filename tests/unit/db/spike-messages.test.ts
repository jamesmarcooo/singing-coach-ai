import { describe, expect, it } from "vitest";
import { DbError } from "../../../src/db/client";
import { en } from "../../../src/ui/i18n/en";
import { messageFor } from "../../../src/ui/screens/DbSpike";

describe("DbSpike messageFor", () => {
  it.each(["init-failed", "init-timeout"] as const)(
    "shows the other-tab message for %s",
    (code) => {
      expect(messageFor(new DbError(code, "x"))).toBe(en.dbSpike.lockedElsewhere);
    },
  );

  it("shows the generic message for query-failed", () => {
    expect(messageFor(new DbError("query-failed", "x"))).toBe(en.dbSpike.unexpectedError);
  });

  it("shows the generic message for non-DbError failures", () => {
    expect(messageFor(new Error("x"))).toBe(en.dbSpike.unexpectedError);
    expect(messageFor("x")).toBe(en.dbSpike.unexpectedError);
  });
});
