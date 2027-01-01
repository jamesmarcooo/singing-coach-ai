// The tab's single database. The storage (OPFS SAH pool) is locked to one worker, so everything
// in the app shares this instance (ADR-0001).
import { createDbClient, type DbClient } from "./client";
import type { OpenInfo } from "./protocol";
import type { Repo } from "./repo";

export type AppDb = {
  /** Dev/spike only; app code uses `repo`: a second Kysely doesn't share its transaction mutex. */
  client: DbClient;
  repo: Repo;
  info: OpenInfo & { persisted: boolean };
};

let appDb: Promise<AppDb> | null = null;

async function openAppDb(): Promise<AppDb> {
  const client = createDbClient();
  const info = await client.open();
  // Imported here so Kysely stays out of the main bundle (ADR-0001).
  const { createSqliteRepo } = await import("./repo");
  const repo = await createSqliteRepo(client);
  return { client, repo, info };
}

/**
 * Debug/e2e only (`window.__scai.sql`): raw SQL on the tab's database, returning the rows, so tests
 * can check stored rows the Repo has no getter for. App code uses the Repo.
 */
export async function debugQuery(
  query: string,
  params?: readonly unknown[],
): Promise<Record<string, unknown>[]> {
  const { client } = await getAppDb();
  return (await client.query(query, params)).rows;
}

/** Opens and migrates on the first call; later calls get the same promise, failed or not. */
export function getAppDb(): Promise<AppDb> {
  return (appDb ??= openAppDb());
}
