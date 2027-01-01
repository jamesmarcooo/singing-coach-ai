import { describe, expect, it } from "vitest";
import { replaceFile, type FilePool } from "../../../src/db/replace-file";

const NAME = "/scai.sqlite3";

/**
 * A stand-in for the SAH pool. Like sqlite-wasm's importDb it overwrites the file in place,
 * so a failing write leaves it damaged (here: empty) unless the caller puts the old bytes back.
 */
function fakePool(initial: Uint8Array, failures: Error[] = []) {
  const files = new Map<string, Uint8Array>([[NAME, initial]]);
  const imports: Uint8Array[] = [];
  const pool: FilePool = {
    exportFile(name) {
      const bytes = files.get(name);
      if (!bytes) throw new Error(`File not found: ${name}`);
      return bytes.slice();
    },
    importDb(name, bytes) {
      imports.push(bytes);
      const failure = failures.shift();
      if (failure) {
        files.set(name, new Uint8Array(0));
        throw failure;
      }
      files.set(name, bytes.slice());
      return bytes.byteLength;
    },
  };
  return { pool, files, imports };
}

const before = new Uint8Array([1, 2, 3, 4]);
const backup = new Uint8Array([9, 8, 7]);

describe("replaceFile", () => {
  it("writes the new bytes", async () => {
    const { pool, files, imports } = fakePool(before);
    await replaceFile(pool, NAME, backup);
    expect(files.get(NAME)).toEqual(backup);
    expect(imports).toHaveLength(1);
  });

  it("puts the previous bytes back and rethrows when the write fails", async () => {
    const diskFull = new Error("Expected to write 3 bytes but wrote 0.");
    const { pool, files, imports } = fakePool(before, [diskFull]);
    await expect(replaceFile(pool, NAME, backup)).rejects.toBe(diskFull);
    expect(files.get(NAME)).toEqual(before);
    expect(imports).toHaveLength(2);
    expect(imports[1]).toEqual(before);
  });

  it("reports the original error when restoring fails too", async () => {
    const first = new Error("import failed");
    const { pool } = fakePool(before, [first, new Error("restore failed")]);
    await expect(replaceFile(pool, NAME, backup)).rejects.toBe(first);
  });

  it("waits for an asynchronous importDb", async () => {
    const { pool, files } = fakePool(before);
    const sync = pool.importDb.bind(pool);
    pool.importDb = async (name, bytes) => {
      await Promise.resolve();
      return sync(name, bytes);
    };
    await replaceFile(pool, NAME, backup);
    expect(files.get(NAME)).toEqual(backup);
  });

  it("changes nothing when the current file cannot be read", async () => {
    const { pool, imports } = fakePool(before);
    await expect(replaceFile(pool, "/missing.sqlite3", backup)).rejects.toThrow("File not found");
    expect(imports).toHaveLength(0);
  });
});
