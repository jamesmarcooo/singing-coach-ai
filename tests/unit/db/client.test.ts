import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient, DbError, OPEN_TIMEOUT_MS } from "../../../src/db/client";
import type { DbRequest, DbResponse } from "../../../src/db/protocol";

/** A stand-in Worker: `reply` decides what (if anything) comes back for each request. */
function fakeWorker(reply: (req: DbRequest) => DbResponse | undefined) {
  const worker = {
    onmessage: null as ((e: MessageEvent<DbResponse>) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    postMessage(req: DbRequest) {
      const res = reply(req);
      if (res) queueMicrotask(() => worker.onmessage?.({ data: res } as MessageEvent<DbResponse>));
    },
  };
  return worker as unknown as Worker;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("createDbClient", () => {
  it("open resolves with the worker's info plus the persistence result", async () => {
    const client = createDbClient(
      fakeWorker((req) => ({
        id: req.id,
        ok: true,
        result: { sqliteVersion: "3.55.0", vfs: "opfs-sahpool" },
      })),
    );
    // Node has no navigator.storage, so persistence reports false.
    await expect(client.open()).resolves.toEqual({
      sqliteVersion: "3.55.0",
      vfs: "opfs-sahpool",
      persisted: false,
    });
  });

  it("maps worker errors to DbError with the same code", async () => {
    const client = createDbClient(
      fakeWorker((req) => ({
        id: req.id,
        ok: false,
        error: { code: "init-failed", message: "locked" },
      })),
    );
    const err = await client.open().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect(err).toMatchObject({ code: "init-failed", message: "locked" });
  });

  it("rejects open with init-timeout when the worker never answers", async () => {
    vi.useFakeTimers();
    const client = createDbClient(fakeWorker(() => undefined));
    const result = client.open().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(await result).toMatchObject({ name: "DbError", code: "init-timeout" });
  });

  it("sends query params and returns the worker's rows", async () => {
    const seen: DbRequest[] = [];
    const client = createDbClient(
      fakeWorker((req) => {
        seen.push(req);
        return {
          id: req.id,
          ok: true,
          result: { rows: [{ n: 1 }], changes: 0, lastInsertRowid: 0 },
        };
      }),
    );
    await expect(client.query("select ? as n", [1])).resolves.toEqual({
      rows: [{ n: 1 }],
      changes: 0,
      lastInsertRowid: 0,
    });
    expect(seen[0]).toMatchObject({ op: "query", sql: "select ? as n", params: [1] });
  });

  it("does not time out open when persist() answers after the open timeout", async () => {
    vi.useFakeTimers();
    // Firefox can hold persist() on a permission prompt for longer than the open timeout.
    vi.stubGlobal("navigator", {
      storage: {
        persist: () =>
          new Promise<boolean>((resolve) =>
            setTimeout(() => resolve(true), OPEN_TIMEOUT_MS + 1000),
          ),
      },
    });
    const client = createDbClient(
      fakeWorker((req) => ({
        id: req.id,
        ok: true,
        result: { sqliteVersion: "3.55.0", vfs: "opfs-sahpool" },
      })),
    );
    const result = client.open().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS + 1000);
    expect(await result).toEqual({ sqliteVersion: "3.55.0", vfs: "opfs-sahpool", persisted: true });
  });
});
