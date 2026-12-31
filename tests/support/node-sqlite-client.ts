// In-memory stand-in for the DB worker (src/db/worker.ts), so DB code can be tested in Node.
import sqlite3InitModule, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import type { DbClient } from "../../src/db/client";
import { deserializeDb, inspectDb } from "../../src/db/inspect";
import type { QueryClient } from "../../src/db/kysely-dialect";

export type NodeSqliteClient = QueryClient &
  Pick<DbClient, "exportBytes" | "importBytes" | "inspectBytes"> & { close(): void };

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
      // A new connection, as in the worker, so per-connection pragmas reset. The live database
      // stays open until the new one is ready.
      const next = deserializeDb(sqlite3, bytes);
      db.close();
      db = next;
    },
    async inspectBytes(bytes) {
      return inspectDb(sqlite3, bytes);
    },
    close() {
      db.close();
    },
  };
}
