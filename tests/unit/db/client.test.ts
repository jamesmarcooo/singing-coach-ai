import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDbClient,
  DbError,
  OPEN_RETRY_DELAY_MS,
  OPEN_TIMEOUT_MS,
  PERSIST_WAIT_MS,
} from "../../../src/db/client";
import type { DbRequest, DbResponse } from "../../../src/db/protocol";

/** A stand-in Worker: `reply` decides what (if anything) comes back for each request. */
function fakeWorker(reply: (req: DbRequest) => DbResponse | undefined) {
  const worker = {
    onmessage: null as ((e: MessageEvent<DbResponse>) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    terminate: vi.fn(),
    postMessage(req: DbRequest) {
      const res = reply(req);
      if (res) queueMicrotask(() => worker.onmessage?.({ data: res } as MessageEvent<DbResponse>));
    },
  };
  return worker as unknown as Worker & typeof worker;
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

  const openingWorker = () =>
    fakeWorker((req) => ({
      id: req.id,
      ok: true,
      result: { sqliteVersion: "3.55.0", vfs: "opfs-sahpool" },
    }));
  const stubPersist = (persist: () => Promise<boolean>) =>
    vi.stubGlobal("navigator", { storage: { persist } });

  it("stops waiting for a persist() that never answers and reports not persisted", async () => {
    vi.useFakeTimers();
    // Firefox can hold persist() on a permission prompt for as long as the learner ignores it.
    stubPersist(() => new Promise<boolean>(() => {}));
    let info: unknown;
    void createDbClient(openingWorker())
      .open()
      .then((result) => (info = result));
    await vi.advanceTimersByTimeAsync(PERSIST_WAIT_MS - 1);
    expect(info).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(info).toEqual({ sqliteVersion: "3.55.0", vfs: "opfs-sahpool", persisted: false });
  });

  it("reports persisted when persist() answers within the wait", async () => {
    vi.useFakeTimers();
    stubPersist(() => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 10)));
    const result = createDbClient(openingWorker()).open();
    await vi.advanceTimersByTimeAsync(10);
    await expect(result).resolves.toMatchObject({ persisted: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  const opened = (req: DbRequest): DbResponse => ({
    id: req.id,
    ok: true,
    result: { sqliteVersion: "3.55.0", vfs: "opfs-sahpool" },
  });
  const failed = (req: DbRequest, code: "init-failed" | "query-failed"): DbResponse => ({
    id: req.id,
    ok: false,
    error: { code, message: "locked" },
  });
  const crash = (worker: Worker) =>
    worker.onerror?.({ preventDefault() {}, message: "boom" } as ErrorEvent);

  it("terminates the worker when open times out, and does not retry", async () => {
    vi.useFakeTimers();
    const seen: DbRequest[] = [];
    const worker = fakeWorker((req) => void seen.push(req));
    const result = createDbClient(worker)
      .open()
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(await result).toMatchObject({ code: "init-timeout" });
    await vi.advanceTimersByTimeAsync(OPEN_RETRY_DELAY_MS);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(seen).toHaveLength(1);
  });

  it("maps a worker error to init-failed while open is pending, without retrying", async () => {
    vi.useFakeTimers();
    const seen: DbRequest[] = [];
    const worker = fakeWorker((req) => void seen.push(req));
    const result = createDbClient(worker)
      .open()
      .catch((e: unknown) => e);
    crash(worker);
    await vi.advanceTimersByTimeAsync(OPEN_RETRY_DELAY_MS);
    expect(await result).toMatchObject({ code: "init-failed", message: "boom" });
    expect(seen).toHaveLength(1);
  });

  it("maps a worker error after a successful open to query-failed", async () => {
    const worker = fakeWorker((req) => (req.op === "open" ? opened(req) : undefined));
    const client = createDbClient(worker);
    await client.open();
    const result = client.query("select 1").catch((e: unknown) => e);
    crash(worker);
    expect(await result).toMatchObject({ name: "DbError", code: "query-failed" });
  });

  it("retries open once, after a delay, when the first attempt fails to initialise", async () => {
    vi.useFakeTimers();
    const seen: DbRequest[] = [];
    const client = createDbClient(
      fakeWorker((req) => {
        seen.push(req);
        return seen.length === 1 ? failed(req, "init-failed") : opened(req);
      }),
    );
    const result = client.open();
    await vi.advanceTimersByTimeAsync(OPEN_RETRY_DELAY_MS - 1);
    expect(seen).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({ vfs: "opfs-sahpool" });
    expect(seen.map((req) => req.op)).toEqual(["open", "open"]);
  });

  it("gives up with init-failed after the one retry", async () => {
    const seen: DbRequest[] = [];
    const client = createDbClient(
      fakeWorker((req) => {
        seen.push(req);
        return failed(req, "init-failed");
      }),
    );
    await expect(client.open()).rejects.toMatchObject({ code: "init-failed" });
    expect(seen).toHaveLength(2);
  });

  it("does not retry other open errors", async () => {
    const seen: DbRequest[] = [];
    const client = createDbClient(
      fakeWorker((req) => {
        seen.push(req);
        return failed(req, "query-failed");
      }),
    );
    await expect(client.open()).rejects.toMatchObject({ code: "query-failed" });
    expect(seen).toHaveLength(1);
  });
});
