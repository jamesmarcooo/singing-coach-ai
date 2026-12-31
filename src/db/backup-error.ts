// Kept apart from repo.ts, so screens can use it without pulling Kysely into the main bundle.

/** Why a file was turned down as a backup. Current data has not been touched. */
export class BackupError extends Error {
  constructor(public code: "not-sqlite" | "newer-schema" | "corrupt") {
    super(`Backup rejected: ${code}`);
    this.name = "BackupError";
  }
}
