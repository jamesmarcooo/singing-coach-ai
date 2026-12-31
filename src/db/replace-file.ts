// Replaces a file in the OPFS SAH pool without risking the learner's data.
// sqlite-wasm's `importDb` (3.55) writes over the existing file's access handle in place:
// a short write truncates it to nothing, and a throwing write leaves it half-written.
// So we read the current bytes first and, if the import fails, write them back.

/** The part of sqlite-wasm's `SAHPoolUtil` this needs. */
export interface FilePool {
  exportFile(name: string): Uint8Array;
  importDb(name: string, bytes: Uint8Array): number | Promise<number>;
}

/**
 * Writes `bytes` as file `name`. The database must be closed. If the write fails, the
 * previous bytes are put back and the original error is rethrown. If reading the current
 * file fails, nothing is written.
 */
export async function replaceFile(pool: FilePool, name: string, bytes: Uint8Array): Promise<void> {
  const previous = pool.exportFile(name);
  try {
    await pool.importDb(name, bytes);
  } catch (err) {
    try {
      await pool.importDb(name, previous);
    } catch {
      // Nothing more we can do here; the import error is the one to report.
    }
    throw err;
  }
}
