// Looks into backup bytes without touching the app's database. Shared by the DB worker and the
// Node test client, so it must not use DOM- or worker-only types.
import type { Database, Sqlite3Static } from "@sqlite.org/sqlite-wasm";

/** Opens the bytes as an in-memory database of their own. The caller closes it. */
export function deserializeDb(sqlite3: Sqlite3Static, bytes: Uint8Array): Database {
  const db = new sqlite3.oo1.DB(":memory:");
  try {
    const rc = sqlite3.capi.sqlite3_deserialize(
      db.pointer!,
      "main",
      sqlite3.wasm.allocFromTypedArray(bytes),
      bytes.byteLength,
      bytes.byteLength,
      // SQLite owns the copy from here: it may grow it, and frees it on close or on failure.
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    db.checkRc(rc);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

/**
 * The newest migration recorded in the bytes, or null without a migrations table (or without a
 * version in it). Throws if SQLite can't read the file or finds it damaged.
 */
export function inspectDb(
  sqlite3: Sqlite3Static,
  bytes: Uint8Array,
): { schemaVersion: number | null } {
  const db = deserializeDb(sqlite3, bytes);
  try {
    // A damaged or cut-off file can still have a readable migrations table.
    const check = db.selectValue("PRAGMA quick_check");
    if (check !== "ok") throw new Error(`Database check failed: ${String(check)}`);
    const table = db.selectValue(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    );
    if (table === undefined) return { schemaVersion: null };
    const version = db.selectValue("SELECT MAX(version) FROM schema_migrations");
    return { schemaVersion: typeof version === "number" ? version : null };
  } finally {
    db.close();
  }
}
