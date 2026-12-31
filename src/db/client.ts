// Main-thread client for the DB worker: a typed request/response wrapper over postMessage.
import type {
  DbErrorCode,
  DbRequest,
  DbResponse,
  InspectOut,
  OpenInfo,
  QueryOut,
} from "./protocol";

export const OPEN_TIMEOUT_MS = 5000;
/** Pause before the one retry of a failed open (ADR-0001, reload race). */
export const OPEN_RETRY_DELAY_MS = 300;
/** How long open() waits for persist() before answering "not persisted". */
export const PERSIST_WAIT_MS = 500;

export class DbError extends Error {
  constructor(
    public code: DbErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DbError";
  }
}

export interface DbClient {
  /**
   * Opens the database, then asks for persistent storage. A first "init-failed" answer is retried
   * once after 300 ms. Rejects with DbError("init-timeout") if the worker has not answered within
   * 5000 ms, and terminates the worker. persist() is not part of that timeout: open() waits at most
   * 500 ms for it, then reports `persisted: false` and leaves the request running.
   */
  open(): Promise<OpenInfo & { persisted: boolean }>;
  query(sql: string, params?: readonly unknown[]): Promise<QueryOut>;
  exportBytes(): Promise<Uint8Array>;
  importBytes(bytes: Uint8Array): Promise<void>;
  /** Reads the schema version of backup bytes; the app's database is not touched. */
  inspectBytes(bytes: Uint8Array): Promise<InspectOut>;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Pending = { resolve: (value: unknown) => void; reject: (err: DbError) => void };

async function requestPersistence(): Promise<boolean> {
  try {
    return (await globalThis.navigator?.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** A permission prompt (Firefox) must not hold up the app: stop waiting after PERSIST_WAIT_MS. */
async function requestPersistenceWithinBudget(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), PERSIST_WAIT_MS);
  });
  try {
    // requestPersistence() never rejects, so losing the race leaves nothing unhandled.
    return await Promise.race([requestPersistence(), budget]);
  } finally {
    clearTimeout(timer);
  }
}

export function createDbClient(
  worker: Worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
): DbClient {
  let nextId = 1;
  const pending = new Map<number, Pending>();
  let openPending = false;
  let crashed = false;

  worker.onmessage = (event: MessageEvent<DbResponse>) => {
    const res = event.data;
    const entry = pending.get(res.id);
    if (!entry) return;
    pending.delete(res.id);
    if (res.ok) entry.resolve(res.result);
    else entry.reject(new DbError(res.error.code, res.error.message));
  };

  // The worker script failed to load or threw at top level: fail everything in flight. Only
  // during open() does that mean the database could not be opened.
  worker.onerror = (event: ErrorEvent) => {
    event.preventDefault();
    crashed = true;
    const code = openPending ? "init-failed" : "query-failed";
    const err = new DbError(code, event.message || "DB worker failed");
    for (const entry of pending.values()) entry.reject(err);
    pending.clear();
  };

  function send<T>(
    req: DistributiveOmit<DbRequest, "id">,
    transfer: Transferable[] = [],
  ): Promise<T> {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      worker.postMessage({ ...req, id } as DbRequest, transfer);
    });
  }

  async function openOnce(): Promise<OpenInfo> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // A worker that opens late must not go on holding the storage lock.
        worker.terminate();
        reject(new DbError("init-timeout", `DB did not open within ${OPEN_TIMEOUT_MS} ms`));
      }, OPEN_TIMEOUT_MS);
    });
    try {
      return await Promise.race([send<OpenInfo>({ op: "open" }), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** One retry: after a reload, the old page's worker may not have released the storage yet. */
  async function openWithRetry(): Promise<OpenInfo> {
    try {
      return await openOnce();
    } catch (err) {
      // A crashed worker would not answer a second request.
      if (crashed || !(err instanceof DbError) || err.code !== "init-failed") throw err;
      await new Promise((resolve) => setTimeout(resolve, OPEN_RETRY_DELAY_MS));
      return openOnce();
    }
  }

  return {
    async open() {
      openPending = true;
      let info: OpenInfo;
      try {
        info = await openWithRetry();
      } finally {
        openPending = false;
      }
      // Outside the open timeout: a slow persist() answer must not be reported as "storage locked".
      const persisted = await requestPersistenceWithinBudget();
      return { ...info, persisted };
    },
    query(sql, params = []) {
      return send<QueryOut>({ op: "query", sql, params });
    },
    exportBytes() {
      return send<Uint8Array>({ op: "export" });
    },
    async importBytes(bytes) {
      await send<null>({ op: "import", bytes });
    },
    inspectBytes(bytes) {
      return send<InspectOut>({ op: "inspect", bytes });
    },
  };
}
