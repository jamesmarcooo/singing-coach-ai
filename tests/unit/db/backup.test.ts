import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Kysely } from "kysely";
import { WorkerSqliteDialect } from "../../../src/db/kysely-dialect";
import { migrate, MIGRATIONS } from "../../../src/db/migrate";
import type { DB } from "../../../src/db/schema";
import { BackupError, createSqliteRepo, type Repo } from "../../../src/db/repo";
import { createNodeSqliteClient, type NodeSqliteClient } from "../../support/node-sqlite-client";

const LATEST = MIGRATIONS.at(-1)!.version;

let client: NodeSqliteClient;
let repo: Repo;
const others: NodeSqliteClient[] = [];

beforeEach(async () => {
  client = await createNodeSqliteClient();
  repo = await createSqliteRepo(client);
  await repo.profile.upsert({ speakingMidi: 50 });
});

afterEach(() => {
  client.close();
  for (const other of others.splice(0)) other.close();
});

/** The bytes of a separate database built from the given statements. */
async function databaseWith(...statements: string[]): Promise<Uint8Array> {
  const other = await createNodeSqliteClient();
  others.push(other);
  for (const statement of statements) await other.query(statement);
  return other.exportBytes();
}

const versionTable = "CREATE TABLE schema_migrations (version INTEGER, applied_at TEXT)";

async function expectRejected(bytes: Uint8Array, code: BackupError["code"]) {
  let imported = false;
  const original = client.importBytes;
  client.importBytes = (b) => {
    imported = true;
    return original(b);
  };

  const error = await repo.importBackup(bytes).then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(BackupError);
  expect((error as BackupError).code).toBe(code);
  // Current data is never touched.
  expect(imported).toBe(false);
  expect((await repo.profile.get())?.speakingMidi).toBe(50);
}

async function schemaVersionOf(c: NodeSqliteClient): Promise<unknown> {
  return (await c.query("SELECT max(version) AS v FROM schema_migrations")).rows[0]?.v;
}

describe("importBackup validation", () => {
  it("rejects non-SQLite file", async () => {
    await expectRejected(new TextEncoder().encode("just some notes, not a database"), "not-sqlite");
    await expectRejected(new Uint8Array(0), "not-sqlite");
  });

  it("rejects newer schema", async () => {
    const bytes = await databaseWith(
      versionTable,
      "INSERT INTO schema_migrations VALUES (99, '2027-01-01T00:00:00Z')",
    );
    await expectRejected(bytes, "newer-schema");
  });

  it("rejects a SQLite file without a migrations table", async () => {
    await expectRejected(await databaseWith("CREATE TABLE notes (body TEXT)"), "corrupt");
  });

  it("rejects an empty migrations table", async () => {
    await expectRejected(await databaseWith(versionTable), "corrupt");
  });

  it("rejects a damaged file that has a SQLite header", async () => {
    const bytes = new Uint8Array(4096).fill(0xab);
    bytes.set(new TextEncoder().encode("SQLite format 3\0"));
    await expectRejected(bytes, "corrupt");
  });

  it("rejects a truncated export", async () => {
    const whole = await repo.exportBackup();
    await expectRejected(whole.slice(0, whole.length / 2), "corrupt");
  });
});

describe("importBackup", () => {
  it("accepts own export", async () => {
    const bytes = await repo.exportBackup();
    await repo.profile.upsert({ speakingMidi: 60 });
    await repo.importBackup(bytes);
    expect((await repo.profile.get())?.speakingMidi).toBe(50);
    expect(await schemaVersionOf(client)).toBe(LATEST);
    expect((await client.query("PRAGMA foreign_keys")).rows).toEqual([{ foreign_keys: 1 }]);
  });

  it("upgrades a v1 backup to the latest schema", async () => {
    const v1 = await createNodeSqliteClient();
    others.push(v1);
    const v1db = new Kysely<DB>({ dialect: new WorkerSqliteDialect(v1) });
    await migrate(v1db, MIGRATIONS.slice(0, 1));
    await v1.query(
      "INSERT INTO profile (id, speaking_midi, created_at) VALUES (1, 48, '2026-12-31T00:00:00.000Z')",
    );
    const bytes = await v1.exportBytes();

    await repo.importBackup(bytes);

    expect(await schemaVersionOf(client)).toBe(LATEST);
    expect((await repo.profile.get())?.speakingMidi).toBe(48);
    expect(typeof (await repo.settings.get("voiceModelDecayedAt"))).toBe("string");
    expect(await repo.range.latest()).toBeNull();
  });

  it("rethrows the import error, not a later migration error", async () => {
    const bytes = await repo.exportBackup();
    const query = client.query;
    client.importBytes = async () => {
      client.query = async () => {
        throw new Error("migration failed too");
      };
      throw new Error("import failed");
    };
    await expect(repo.importBackup(bytes)).rejects.toThrow("import failed");
    client.query = query;
  });
});

// These check the test client's side of the repo contract (a failed import or an inspect
// leaves the live data alone). The worker's restore-on-failure is covered in replace-file.test.ts.
describe("node test client (repo contract)", () => {
  it("leaves the live data alone when an import fails", async () => {
    const huge = { byteLength: -1 } as unknown as Uint8Array;
    await expect(client.importBytes(huge)).rejects.toThrow();
    expect((await repo.profile.get())?.speakingMidi).toBe(50);
  });

  it("inspects without touching the live database", async () => {
    const bytes = await databaseWith("CREATE TABLE notes (body TEXT)");
    expect(await client.inspectBytes(bytes)).toEqual({ schemaVersion: null });
    expect((await repo.profile.get())?.speakingMidi).toBe(50);
  });
});
