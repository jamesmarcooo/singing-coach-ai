import { Kysely } from "kysely";
import { describe, expect, it } from "vitest";
import type { QueryOut } from "../../../src/db/protocol";
import { WorkerSqliteDialect } from "../../../src/db/kysely-dialect";

interface TestDb {
  spike_counter: { id: number; created_at: string };
}

type Call = { sql: string; params: readonly unknown[] };

function fakeClient(rows: Record<string, unknown>[] = []) {
  const calls: Call[] = [];
  return {
    calls,
    async query(sql: string, params: readonly unknown[] = []): Promise<QueryOut> {
      calls.push({ sql, params });
      // Yield so that interleaving would show up if the driver did not serialise.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { rows, changes: 1, lastInsertRowid: 7 };
    },
  };
}

function makeDb(client: ReturnType<typeof fakeClient>) {
  return new Kysely<TestDb>({ dialect: new WorkerSqliteDialect(client) });
}

describe("WorkerSqliteDialect", () => {
  it("compiles SQLite SQL with bound params and maps rows through", async () => {
    const client = fakeClient([{ id: 3 }]);
    const db = makeDb(client);

    const rows = await db.selectFrom("spike_counter").select("id").where("id", "=", 3).execute();

    expect(rows).toEqual([{ id: 3 }]);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.sql).toContain('where "id" = ?');
    expect(client.calls[0]?.params).toEqual([3]);
  });

  it("maps changes and lastInsertRowid to bigint results", async () => {
    const client = fakeClient();
    const db = makeDb(client);

    const result = await db
      .insertInto("spike_counter")
      .values({ id: 7, created_at: "2026-12-31" })
      .executeTakeFirstOrThrow();

    expect(result.insertId).toBe(7n);
    expect(result.numInsertedOrUpdatedRows).toBe(1n);
  });

  it("wraps a transaction in BEGIN and COMMIT", async () => {
    const client = fakeClient();
    const db = makeDb(client);

    await db.transaction().execute(async (trx) => {
      await trx.selectFrom("spike_counter").select("id").execute();
    });

    expect(client.calls.map((c) => c.sql)).toEqual([
      "BEGIN",
      'select "id" from "spike_counter"',
      "COMMIT",
    ]);
  });

  it("sends ROLLBACK when the transaction body throws", async () => {
    const client = fakeClient();
    const db = makeDb(client);

    await expect(
      db.transaction().execute(async (trx) => {
        await trx.selectFrom("spike_counter").select("id").execute();
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(client.calls.map((c) => c.sql)).toEqual([
      "BEGIN",
      'select "id" from "spike_counter"',
      "ROLLBACK",
    ]);
  });

  it("runs concurrent transactions strictly one after the other", async () => {
    const client = fakeClient();
    const db = makeDb(client);

    await Promise.all([
      db.transaction().execute(async (trx) => {
        await trx.selectFrom("spike_counter").select("id").where("id", "=", 1).execute();
      }),
      db.transaction().execute(async (trx) => {
        await trx.selectFrom("spike_counter").select("id").where("id", "=", 2).execute();
      }),
    ]);

    const order = client.calls.map((c) =>
      c.sql.startsWith("select") ? `q${String(c.params[0])}` : c.sql,
    );
    expect(order).toEqual(["BEGIN", "q1", "COMMIT", "BEGIN", "q2", "COMMIT"]);
  });

  it("does not support streaming queries", async () => {
    const client = fakeClient();
    const db = makeDb(client);

    const stream = db.selectFrom("spike_counter").select("id").stream();
    await expect(stream.next()).rejects.toThrow("streamQuery not supported");
  });
});
