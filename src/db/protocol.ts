// Message protocol between the main thread (client.ts) and the DB worker (worker.ts).
// Shared by both TypeScript projects, so it must not use DOM- or worker-only types.

export type DbRequest =
  | { id: number; op: "open" }
  | { id: number; op: "query"; sql: string; params: readonly unknown[] }
  | { id: number; op: "export" }
  | { id: number; op: "import"; bytes: Uint8Array }
  | { id: number; op: "inspect"; bytes: Uint8Array };

export type OpenInfo = { sqliteVersion: string; vfs: "opfs-sahpool" };

export type QueryOut = {
  rows: Record<string, unknown>[];
  changes: number;
  lastInsertRowid: number;
};

export type InspectOut = { schemaVersion: number | null };

export type DbErrorCode = "init-failed" | "init-timeout" | "query-failed";

export type DbResponse =
  | { id: number; ok: true; result: OpenInfo | QueryOut | InspectOut | Uint8Array | null }
  | { id: number; ok: false; error: { code: DbErrorCode; message: string } };
