import { Kysely, sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkerSqliteDialect } from "../../../src/db/kysely-dialect";
import { migrate, MIGRATIONS, schemaVersion } from "../../../src/db/migrate";
import type { DB } from "../../../src/db/schema";
import { createNodeSqliteClient } from "../../support/node-sqlite-client";

const LATEST = MIGRATIONS.at(-1)!.version;

const TABLES = [
  "attempt",
  "baseline",
  "note_event",
  "note_stats",
  "pitch_trace",
  "profile",
  "range_result",
  "schema_migrations",
  "session",
  "settings",
];

let client: Awaited<ReturnType<typeof createNodeSqliteClient>>;
let db: Kysely<DB>;

beforeEach(async () => {
  client = await createNodeSqliteClient();
  db = new Kysely<DB>({ dialect: new WorkerSqliteDialect(client) });
});

afterEach(async () => {
  await db.destroy();
  client.close();
});

async function names(type: "table" | "index"): Promise<string[]> {
  const out = await client.query(
    "SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name",
    [type],
  );
  return out.rows.map((row) => String(row.name));
}

async function foreignKeys(): Promise<unknown> {
  return (await client.query("PRAGMA foreign_keys")).rows[0]?.foreign_keys;
}

async function insertSessionWithAttempt(): Promise<number> {
  const session = await db
    .insertInto("session")
    .values({ started_at: "2026-12-31T10:00:00.000Z", level_at_start: "L0" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const attempt = await db
    .insertInto("attempt")
    .values({
      session_id: session.id,
      kind: "baseline",
      started_at: "2026-12-31T10:00:01.000Z",
      duration_ms: 4000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("pitch_trace")
    .values({
      attempt_id: attempt.id,
      frame_hz: 187.5,
      codec: "f32-u8-i8-delta-v1",
      data: new Uint8Array([1, 2, 3]),
    })
    .execute();
  return session.id;
}

describe("migrate", () => {
  it("migrates an empty database to the latest version", async () => {
    expect(await schemaVersion(db)).toBe(0);
    expect(await migrate(db)).toEqual({ from: 0, to: LATEST });

    expect(await names("table")).toEqual(TABLES);
    expect(await names("index")).toEqual(["attempt_session", "note_event_midi"]);
    const rows = await db.selectFrom("schema_migrations").selectAll().execute();
    expect(rows.map((row) => row.version)).toEqual(MIGRATIONS.map((m) => m.version));
    expect(new Date(rows[0]!.applied_at).toISOString()).toBe(rows[0]!.applied_at);
    expect(await schemaVersion(db)).toBe(LATEST);
  });

  it("is idempotent", async () => {
    await migrate(db);
    const before = await db.selectFrom("schema_migrations").selectAll().execute();

    expect(await migrate(db)).toEqual({ from: LATEST, to: LATEST });

    expect(await db.selectFrom("schema_migrations").selectAll().execute()).toEqual(before);
    expect(await names("table")).toEqual(TABLES);
  });

  it("runs each migration in one transaction", async () => {
    const broken = [{ version: 1, statements: ["CREATE TABLE half (x INTEGER)", "NOT SQL"] }];

    await expect(migrate(db, broken)).rejects.toThrow(/syntax error/);

    expect(await schemaVersion(db)).toBe(0);
    expect(await names("table")).toEqual([]);
  });

  it("enforces foreign keys", async () => {
    await migrate(db);
    expect(await foreignKeys()).toBe(1);
    const sessionId = await insertSessionWithAttempt();

    await db.deleteFrom("session").where("id", "=", sessionId).execute();

    expect(await db.selectFrom("attempt").selectAll().execute()).toEqual([]);
    expect(await db.selectFrom("pitch_trace").selectAll().execute()).toEqual([]);
  });

  it("v2 adds the range_result columns and the voiceModelDecayedAt setting", async () => {
    await migrate(db, MIGRATIONS.slice(0, 1));
    await sql`INSERT INTO range_result (full_low_midi, created_at) VALUES (45, '2026-12-31')`.execute(
      db,
    );

    expect(await migrate(db)).toEqual({ from: 1, to: LATEST });

    const columns = await client.query("SELECT name FROM pragma_table_info('range_result')");
    expect(columns.rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(["voice_type_json", "comfortable_source"]),
    );
    // Existing rows keep their data and read null in the new columns.
    expect(
      (
        await client.query(
          "SELECT full_low_midi, voice_type_json, comfortable_source FROM range_result",
        )
      ).rows,
    ).toEqual([{ full_low_midi: 45, voice_type_json: null, comfortable_source: null }]);
    const setting = await client.query(
      "SELECT value FROM settings WHERE key = 'voiceModelDecayedAt'",
    );
    const value = JSON.parse(String(setting.rows[0]?.value)) as string;
    expect(new Date(value).toISOString()).toBe(value);
  });

  it("v2 keeps a voiceModelDecayedAt that is already stored", async () => {
    await migrate(db, MIGRATIONS.slice(0, 1));
    await sql`INSERT INTO settings (key, value) VALUES ('voiceModelDecayedAt', '"2026-12-01T00:00:00.000Z"')`.execute(
      db,
    );

    await migrate(db);

    const setting = await client.query(
      "SELECT value FROM settings WHERE key = 'voiceModelDecayedAt'",
    );
    expect(setting.rows).toEqual([{ value: '"2026-12-01T00:00:00.000Z"' }]);
  });

  it("turns foreign keys on again when already up to date", async () => {
    await migrate(db);
    await sql`PRAGMA foreign_keys = OFF`.execute(db);

    await migrate(db);

    expect(await foreignKeys()).toBe(1);
  });
});

describe("node sqlite client", () => {
  it("round-trips the database through export and import", async () => {
    await migrate(db);
    await insertSessionWithAttempt();
    const bytes = await client.exportBytes();
    await db.deleteFrom("session").execute();

    await client.importBytes(bytes);

    // Like the worker, an import reopens the connection, so per-connection pragmas reset.
    expect(await foreignKeys()).toBe(0);
    expect(await migrate(db)).toEqual({ from: LATEST, to: LATEST });
    expect(await db.selectFrom("attempt").selectAll().execute()).toHaveLength(1);
    // The imported database stays writable and can grow.
    await insertSessionWithAttempt();
    expect(await db.selectFrom("attempt").selectAll().execute()).toHaveLength(2);
  });
});
