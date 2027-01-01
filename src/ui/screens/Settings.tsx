import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { BackupError } from "../../db/backup-error";
import type { Settings as StoredSettings } from "../../db/repo";
import { en } from "../../i18n/en";
import { useRepo } from "../RepoProvider";

type Timbre = NonNullable<StoredSettings["timbre"]>;

const TIMBRES: readonly (readonly [Timbre, string])[] = [
  ["soft", en.timbreSoft],
  ["pure", en.timbrePure],
];

const BACKUP_ERRORS: Record<BackupError["code"], string> = {
  "not-sqlite": en.backupNotSqlite,
  "newer-schema": en.backupNewer,
  corrupt: en.backupCorrupt,
};

/** The file is named after the learner's own day, not the UTC one. */
function backupFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `singing-coach-backup-${day}.sqlite`;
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

export function Settings() {
  const repo = useRepo();
  const [stored, setStored] = useState<{ timbre: Timbre; lastBackupAt?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the database holds, to go back to when a choice can't be saved. */
  const savedTimbre = useRef<Timbre>("soft");

  useEffect(() => {
    let active = true;
    Promise.all([repo.settings.get("timbre"), repo.settings.get("lastBackupAt")]).then(
      ([timbre = "soft", lastBackupAt]) => {
        if (!active) return;
        savedTimbre.current = timbre;
        setStored({ timbre, lastBackupAt });
      },
      () => {
        if (active) setError(en.settingsFailed);
      },
    );
    return () => {
      active = false;
    };
  }, [repo]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof BackupError ? BACKUP_ERRORS[err.code] : en.settingsFailed);
    } finally {
      setBusy(false);
    }
  }

  const exportBackup = () =>
    run(async () => {
      const date = new Date();
      download(await repo.exportBackup(), backupFilename(date));
      const lastBackupAt = date.toISOString();
      await repo.settings.set("lastBackupAt", lastBackupAt);
      setStored((s) => s && { ...s, lastBackupAt });
    });

  function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Cleared, so that choosing the same file again is still a change.
    input.value = "";
    if (!file || !window.confirm(en.importConfirm)) return;
    void run(async () => {
      await repo.importBackup(new Uint8Array(await file.arrayBuffer()));
      // Every screen reads its data afresh.
      window.location.reload();
    });
  }

  function chooseTimbre(timbre: Timbre) {
    const show = (value: Timbre) => setStored((s) => s && { ...s, timbre: value });
    // Shown at once, so the click is answered before the write finishes.
    show(timbre);
    void run(async () => {
      try {
        await repo.settings.set("timbre", timbre);
        savedTimbre.current = timbre;
        show(timbre);
      } catch (err) {
        show(savedTimbre.current);
        throw err;
      }
    });
  }

  return (
    <>
      <h2>{en.settingsTitle}</h2>
      {error && (
        <p role="alert" className="card">
          {error}
        </p>
      )}
      {stored && (
        <>
          <p>
            {stored.lastBackupAt
              ? en.lastBackup(new Date(stored.lastBackupAt).toLocaleDateString())
              : en.noBackupYet}
          </p>
          <p>
            <button type="button" disabled={busy} onClick={() => void exportBackup()}>
              {en.exportBackup}
            </button>
          </p>
          <p>
            <label>
              {en.importBackup}{" "}
              <input type="file" accept=".sqlite" disabled={busy} onChange={importBackup} />
            </label>
          </p>
          <fieldset>
            <legend>{en.timbreLabel}</legend>
            {TIMBRES.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="timbre"
                  checked={stored.timbre === value}
                  onChange={() => chooseTimbre(value)}
                />{" "}
                {label}{" "}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <p>
        <a href="#/">{en.backToHome}</a>
      </p>
    </>
  );
}
