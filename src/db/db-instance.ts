// The tab's single database. The storage (OPFS SAH pool) is locked to one worker, so everything
// in the app shares this instance (ADR-0001).
import { createDbClient, type DbClient } from "./client";
import type { OpenInfo } from "./protocol";
import { createSqliteRepo, type Repo } from "./repo";

export type AppDb = { client: DbClient; repo: Repo; info: OpenInfo & { persisted: boolean } };

let appDb: Promise<AppDb> | null = null;

async function openAppDb(): Promise<AppDb> {
  const client = createDbClient();
  const info = await client.open();
  const repo = await createSqliteRepo(client);
  return { client, repo, info };
}

/** Opens and migrates on the first call; later calls get the same promise, failed or not. */
export function getAppDb(): Promise<AppDb> {
  return (appDb ??= openAppDb());
}
