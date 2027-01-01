// Storage spike page (#/spike/db): proves SQLite-wasm on the OPFS SAH pool works without
// COOP/COEP headers, next to a YouTube iframe, and that a second tab is refused safely.
import { Kysely, type Generated } from "kysely";
import { useEffect, useState } from "react";
import { DbError } from "../../db/client";
import { getAppDb, type AppDb } from "../../db/db-instance";
import { WorkerSqliteDialect } from "../../db/kysely-dialect";
import { en } from "../../i18n/en";

const t = en.dbSpike;
const BACKUP_FILENAME = "singing-coach-backup.sqlite";
const YOUTUBE_TEST_SRC = "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE";

interface SpikeDb {
  spike_counter: { id: Generated<number>; created_at: string };
}

type Ready = AppDb["info"];
type Status =
  { kind: "opening" } | { kind: "ready"; info: Ready } | { kind: "error"; message: string };

type Session = AppDb & { db: Kysely<SpikeDb> };

let session: Promise<Session> | null = null;

/** The spike's own table, beside the app's core tables. */
async function createCounterTable(db: Kysely<SpikeDb>): Promise<void> {
  await db.schema
    .createTable("spike_counter")
    .ifNotExists()
    .addColumn("id", "integer", (col) => col.primaryKey())
    .addColumn("created_at", "text", (col) => col.notNull())
    .execute();
}

function getSession(): Promise<Session> {
  session ??= (async () => {
    const app = await getAppDb();
    const db = new Kysely<SpikeDb>({ dialect: new WorkerSqliteDialect(app.client) });
    await createCounterTable(db);
    return { ...app, db };
  })();
  return session;
}

async function countRows(db: Kysely<SpikeDb>): Promise<number> {
  const row = await db
    .selectFrom("spike_counter")
    .select((eb) => eb.fn.countAll<number>().as("n"))
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/** Only a failed or timed-out open means another tab holds the storage. */
export function messageFor(err: unknown): string {
  if (err instanceof DbError && (err.code === "init-failed" || err.code === "init-timeout")) {
    return t.lockedElsewhere;
  }
  return t.unexpectedError;
}

function showError(err: unknown): Status {
  console.error(err);
  return { kind: "error", message: messageFor(err) };
}

function download(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(
    new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/vnd.sqlite3" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function DbSpike() {
  const [status, setStatus] = useState<Status>({ kind: "opening" });
  const [count, setCount] = useState<number | null>(null);
  const [exportedBytes, setExportedBytes] = useState<number | null>(null);
  const [imported, setImported] = useState(false);

  useEffect(() => {
    let active = true;
    getSession()
      .then(async ({ db, info }) => {
        const n = await countRows(db);
        if (!active) return;
        setStatus({ kind: "ready", info });
        setCount(n);
      })
      .catch((err: unknown) => {
        if (active) setStatus(showError(err));
      });
    return () => {
      active = false;
    };
  }, []);

  async function addOne() {
    try {
      const { db } = await getSession();
      await db
        .insertInto("spike_counter")
        .values({ created_at: new Date().toISOString() })
        .execute();
      setCount(await countRows(db));
    } catch (err) {
      setStatus(showError(err));
    }
  }

  async function importBackup(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    // So that picking the same file again fires another change event.
    input.value = "";
    try {
      setImported(false);
      const { repo, db } = await getSession();
      await repo.importBackup(new Uint8Array(await file.arrayBuffer()));
      // A backup made by the app itself has no spike table.
      await createCounterTable(db);
      setCount(await countRows(db));
      setImported(true);
    } catch (err) {
      setStatus(showError(err));
    }
  }

  async function exportBackup() {
    try {
      const { repo } = await getSession();
      const bytes = await repo.exportBackup();
      setExportedBytes(bytes.byteLength);
      download(bytes, BACKUP_FILENAME);
    } catch (err) {
      setStatus(showError(err));
    }
  }

  return (
    <section>
      <h2>{t.title}</h2>
      <p>{t.crossOriginIsolated(window.crossOriginIsolated)}</p>

      {status.kind === "opening" && <p>{t.opening}</p>}
      {status.kind === "error" && <p role="alert">{status.message}</p>}
      {status.kind === "ready" && (
        <>
          <p>{t.storageReady(status.info.sqliteVersion)}</p>
          <p>{t.persistentStorage(status.info.persisted)}</p>
          {count !== null && <p>{t.count(count)}</p>}
          <button type="button" onClick={() => void addOne()}>
            {t.addOne}
          </button>{" "}
          <button type="button" onClick={() => void exportBackup()}>
            {t.exportBackup}
          </button>
          {exportedBytes !== null && <p>{t.exported(exportedBytes)}</p>}
          <p>
            <label>
              {t.importBackup}{" "}
              <input
                type="file"
                accept=".sqlite"
                onChange={(event) => void importBackup(event.target)}
              />
            </label>
          </p>
          {imported && <p>{t.imported}</p>}
        </>
      )}

      <iframe
        src={YOUTUBE_TEST_SRC}
        title={t.youtubeTitle}
        width={560}
        height={315}
        allow="encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </section>
  );
}
