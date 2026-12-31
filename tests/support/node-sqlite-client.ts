// In-memory stand-in for the DB worker (src/db/worker.ts), so DB code can be tested in Node.
import sqlite3InitModule, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import type { DbClient } from "../../src/db/client";
import type { QueryClient } from "../../src/db/kysely-dialect";

export type NodeSqliteClient = QueryClient &
  Pick<DbClient, "exportBytes" | "importBytes"> & { close(): void };

let loading: Promise<Sqlite3Static> | null = null;

export async function createNodeSqliteClient(): Promise<NodeSqliteClient> {
  const sqlite3 = await (loading ??= sqlite3InitModule());
  let db: Database = new sqlite3.oo1.DB(":memory:");

  return {
    async query(sql, params = []) {
      const rows = db.exec({
        sql,
        bind: params.length > 0 ? (params as Parameters<Database["exec"]>[0]["bind"]) : undefined,
        rowMode: "object",
        returnValue: "resultRows",
      }) as Record<string, unknown>[];
      return {
        rows,
        changes: Number(db.changes()),
        lastInsertRowid: Number(sqlite3.capi.sqlite3_last_insert_rowid(db.pointer!)),
      };
    },
    async exportBytes() {
      return sqlite3.capi.sqlite3_js_db_export(db.pointer!);
    },
    async importBytes(bytes) {
      // A new connection, as in the worker, so per-connection pragmas reset.
      const next = new sqlite3.oo1.DB(":memory:");
      const rc = sqlite3.capi.sqlite3_deserialize(
        next.pointer!,
        "main",
        sqlite3.wasm.allocFromTypedArray(bytes),
        bytes.byteLength,
        bytes.byteLength,
        // SQLite owns the copy from here: it may grow it, and frees it on close.
        sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
      );
      next.checkRc(rc);
      db.close();
      db = next;
    },
    close() {
      db.close();
    },
  };
}
