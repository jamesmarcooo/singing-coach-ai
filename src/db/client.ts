// Main-thread client for the DB worker: a typed request/response wrapper over postMessage.
import type { DbErrorCode, DbRequest, DbResponse, OpenInfo, QueryOut } from "./protocol";

export const OPEN_TIMEOUT_MS = 5000;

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
   * Opens the database, then asks for persistent storage. Rejects with DbError("init-timeout")
   * if the worker has not opened within 5000 ms (the persist() request is not timed).
   */
  open(): Promise<OpenInfo & { persisted: boolean }>;
  query(sql: string, params?: readonly unknown[]): Promise<QueryOut>;
  exportBytes(): Promise<Uint8Array>;
  importBytes(bytes: Uint8Array): Promise<void>;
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

export function createDbClient(
  worker: Worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
): DbClient {
  let nextId = 1;
  const pending = new Map<number, Pending>();

  worker.onmessage = (event: MessageEvent<DbResponse>) => {
    const res = event.data;
    const entry = pending.get(res.id);
    if (!entry) return;
    pending.delete(res.id);
    if (res.ok) entry.resolve(res.result);
    else entry.reject(new DbError(res.error.code, res.error.message));
  };

  // The worker script itself failed to load or threw at top level: fail everything in flight.
  worker.onerror = (event: ErrorEvent) => {
    event.preventDefault();
    const err = new DbError("init-failed", event.message || "DB worker failed to start");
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

  return {
    async open() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new DbError("init-timeout", `DB did not open within ${OPEN_TIMEOUT_MS} ms`)),
          OPEN_TIMEOUT_MS,
        );
      });
      let info: OpenInfo;
      try {
        info = await Promise.race([send<OpenInfo>({ op: "open" }), timeout]);
      } finally {
        clearTimeout(timer);
      }
      // Outside the timeout: persist() can wait on a permission prompt (Firefox), and a slow
      // answer must not be reported as "storage locked".
      const persisted = await requestPersistence();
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
  };
}
