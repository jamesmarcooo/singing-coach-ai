// DB worker: owns the SQLite-wasm instance on the OPFS "SAH pool" VFS (spec D5).
// The SAH pool needs no COOP/COEP headers (spec §5.4). Only one tab at a time can hold
// the pool's sync access handles; a second tab fails to install the VFS and reports
// "init-failed". `preserveOnInitFailure` makes sure that failure never wipes the data.
// The client may ask to open once more (a reload race); we never retry with `clearOnInit`.
import sqlite3InitModule, {
  type Database,
  type SAHPoolUtil,
  type Sqlite3Static,
} from "@sqlite.org/sqlite-wasm";
import { inspectDb } from "./inspect";
import { replaceFile } from "./replace-file";
import type {
  DbErrorCode,
  DbRequest,
  DbResponse,
  InspectOut,
  OpenInfo,
  QueryOut,
} from "./protocol";

const DB_FILE = "/scai.sqlite3";
const VFS_NAME = "scai";

const poolOptions: Parameters<Sqlite3Static["installOpfsSAHPoolVfs"]>[0] & {
  /** Read by sqlite-wasm but missing from its types. */
  forceReinitIfPreviouslyFailed: boolean;
} = {
  name: VFS_NAME,
  preserveOnInitFailure: true,
  // sqlite-wasm otherwise keeps returning the first failure for this VFS name.
  forceReinitIfPreviouslyFailed: true,
};

type Opened = { sqlite3: Sqlite3Static; pool: SAHPoolUtil; db: Database };

let opening: Promise<Opened> | null = null;
let opened: Opened | null = null;

class OpError extends Error {
  constructor(
    readonly code: DbErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

async function openOnce(): Promise<Opened> {
  try {
    const sqlite3 = await sqlite3InitModule();
    const pool = await sqlite3.installOpfsSAHPoolVfs(poolOptions);
    const db = new pool.OpfsSAHPoolDb(DB_FILE);
    opened = { sqlite3, pool, db };
    return opened;
  } catch (err) {
    throw new OpError("init-failed", errorMessage(err));
  }
}

async function open(): Promise<OpenInfo> {
  // The worker never retries by itself, but forgets a failure so the next request can try again.
  opening ??= openOnce().catch((err: unknown) => {
    opening = null;
    throw err;
  });
  const { sqlite3 } = await opening;
  return { sqliteVersion: sqlite3.version.libVersion, vfs: "opfs-sahpool" };
}

function requireOpen(): Opened {
  if (!opened) throw new OpError("query-failed", "Database is not open");
  return opened;
}

function query(sql: string, params: readonly unknown[]): QueryOut {
  const { sqlite3, db } = requireOpen();
  try {
    const rows = db.exec({
      sql,
      bind: params.length > 0 ? (params as Parameters<Database["exec"]>[0]["bind"]) : undefined,
      rowMode: "object",
      returnValue: "resultRows",
    }) as Record<string, unknown>[];
    const changes = Number(db.changes());
    const lastInsertRowid = Number(sqlite3.capi.sqlite3_last_insert_rowid(db.pointer!));
    return { rows, changes, lastInsertRowid };
  } catch (err) {
    throw new OpError("query-failed", errorMessage(err));
  }
}

function exportBytes(): Uint8Array {
  const { pool } = requireOpen();
  try {
    return pool.exportFile(DB_FILE);
  } catch (err) {
    throw new OpError("query-failed", errorMessage(err));
  }
}

async function importBytes(bytes: Uint8Array): Promise<null> {
  const current = requireOpen();
  try {
    current.db.close();
    // Reads the closed file first and writes it back if the import fails part-way.
    await replaceFile(current.pool, DB_FILE, bytes);
  } catch (err) {
    throw new OpError("query-failed", errorMessage(err));
  } finally {
    // Reopen the file: the imported data, or the previous data restored after a failed import.
    current.db = new current.pool.OpfsSAHPoolDb(DB_FILE);
  }
  return null;
}

/** Reads an in-memory copy of the bytes; the file in the pool is not involved. */
function inspectBytes(bytes: Uint8Array): InspectOut {
  const { sqlite3 } = requireOpen();
  try {
    return inspectDb(sqlite3, bytes);
  } catch (err) {
    throw new OpError("query-failed", errorMessage(err));
  }
}

async function handle(req: DbRequest): Promise<DbResponse> {
  try {
    switch (req.op) {
      case "open":
        return { id: req.id, ok: true, result: await open() };
      case "query":
        return { id: req.id, ok: true, result: query(req.sql, req.params) };
      case "export":
        return { id: req.id, ok: true, result: exportBytes() };
      case "import":
        return { id: req.id, ok: true, result: await importBytes(req.bytes) };
      case "inspect":
        return { id: req.id, ok: true, result: inspectBytes(req.bytes) };
    }
  } catch (err) {
    if (err instanceof OpError) {
      return { id: req.id, ok: false, error: { code: err.code, message: err.message } };
    }
    return { id: req.id, ok: false, error: { code: "query-failed", message: errorMessage(err) } };
  }
}

// Requests are handled strictly in arrival order, so an import never overlaps a query.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<DbRequest>) => {
  const req = event.data;
  queue = queue
    .then(async () => {
      const res = await handle(req);
      try {
        if (res.ok && res.result instanceof Uint8Array) {
          postMessage(res, [res.result.buffer as ArrayBuffer]);
        } else {
          postMessage(res);
        }
      } catch (err) {
        // e.g. DataCloneError: tell the caller instead of leaving it waiting.
        postFailure(req.id, err);
      }
    })
    .catch((err: unknown) => {
      // Last resort (e.g. a malformed request): answer and keep the queue usable.
      postFailure(req.id, err);
    });
};

function postFailure(id: number, err: unknown) {
  try {
    const res: DbResponse = {
      id,
      ok: false,
      error: { code: "query-failed", message: errorMessage(err) },
    };
    postMessage(res);
  } catch (postErr) {
    // Nothing more we can send; keep the queue alive for later requests.
    console.error(postErr);
  }
}
