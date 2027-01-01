// Migration runner: applies the numbered migrations newer than the database's schema version.
import { sql, type Kysely } from "kysely";
import * as core from "./migrations/0001_core";
import * as voiceModel from "./migrations/0002_voice_model";
import type { DB } from "./schema";

export type Migration = { version: number; statements: readonly string[] };

/** In ascending version order. Append only. */
export const MIGRATIONS: readonly Migration[] = [core, voiceModel];

/** The highest applied migration, or 0 for an empty database. */
export async function schemaVersion(db: Kysely<DB>): Promise<number> {
  const table = await sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'
  `.execute(db);
  if (table.rows.length === 0) return 0;
  const row = await db
    .selectFrom("schema_migrations")
    .select((eb) => eb.fn.max("version").as("version"))
    .executeTakeFirst();
  return row?.version ?? 0;
}

/**
 * Brings the database up to date, one transaction per migration. Also turns foreign keys on:
 * that setting belongs to the connection, so call this again whenever the database is reopened.
 */
export async function migrate(
  db: Kysely<DB>,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<{ from: number; to: number }> {
  // SQLite ignores this pragma inside a transaction, so it has to run before the first one.
  await sql`PRAGMA foreign_keys = ON`.execute(db);

  const from = await schemaVersion(db);
  let to = from;
  for (const migration of migrations) {
    if (migration.version <= to) continue;
    await db.transaction().execute(async (trx) => {
      for (const statement of migration.statements) await sql.raw(statement).execute(trx);
      await trx
        .insertInto("schema_migrations")
        .values({ version: migration.version, applied_at: new Date().toISOString() })
        .execute();
    });
    to = migration.version;
  }
  return { from, to };
}
