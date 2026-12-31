# ADR-0001: Browser storage — keep SQLite-wasm on the OPFS SAH pool

- **Status:** Accepted (Chromium verified; Firefox/Safari pending, see "Owner TODOs"). Amended 2026-12-31 (Week 2): production `Repo` follow-ups done, backup flow and its known limits recorded.
- **Date:** 2026-12-31
- **Deciders:** owner, architect
- **Relates to:** spec §0 D5, §5.4, §8.1, §12.1 R1/R10/R12; week-1 plan Tasks 10–11; week-2 plan Tasks 3–4

## Context

- **D5 (binding):** data stays in the browser in SQLite-wasm (`@sqlite.org/sqlite-wasm`, OPFS "SAH pool" VFS, in a Web Worker, typed queries with Kysely), with one-click `.sqlite` export and a weekly backup reminder. If the week-1 spike fails, fall back to IndexedDB (Dexie) behind the same `Repo` interface.
- **No COOP/COEP (§5.4):** cross-origin isolation must not be required. GitHub Pages cannot set headers, and COEP would break the YouTube embed. The SAH pool VFS was chosen because, unlike the plain `opfs` VFS, it does not need `SharedArrayBuffer`.
- **YouTube:** the opt-in `youtube-nocookie.com` iframe must coexist with storage on the same page.
- **Risk R1 (§12.1):** the SAH pool might need isolation in practice, or conflict with the iframe. The plan's switch trigger was: *SAH pool init fails without COOP/COEP* → Dexie.

## Decision

**Keep SQLite-wasm on the OPFS SAH pool VFS with Kysely**, as D5 specifies. The switch trigger did not fire.

- The worker calls `installOpfsSAHPoolVfs({ name: "scai", preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true })` and opens `/scai.sqlite3`. It never uses `clearOnInit`.
  - The client retries a failed open **once**, 300 ms later, and only for an `init-failed` answer from a live worker (see "Reload race"). A timeout or a crashed worker is not retried.
  - `forceReinitIfPreviouslyFailed` is what makes that retry real: without it, sqlite-wasm keeps returning the first failure for the same VFS name. The option is read by sqlite-wasm 3.55 but missing from its types, so the worker declares it locally.
  - `preserveOnInitFailure` still guards the retry, so a retry can never wipe data.
- Kysely talks to the worker through `WorkerSqliteDialect` (one logical connection behind a mutex; transactions are `BEGIN`/`COMMIT`/`ROLLBACK`).
- **Dexie stays the fallback** behind the same `Repo` interface; no Dexie code is written now.
- **Scope:** this decision is verified on **Chromium only**. It holds for Firefox and Safari once the owner TODO below passes.

**What would reverse it** (switch the affected browsers, or all, to `DexieRepo`):
1. SAH pool init fails in Firefox or Safari (current versions) without COOP/COEP.
2. The deployed GitHub Pages build fails `#/spike/db` where the local preview passed.
3. Data loss in any browser: data missing after reload, or a second tab wiping the first tab's data.
4. Init consistently slower than the 5 s open timeout on the owner's hardware.

If only Safari fails, prefer choosing `DexieRepo` per browser at startup over abandoning SQLite (Chrome-first per R12); that choice needs its own ADR.

## Evidence (Task 10, commits `ddf61c1`, `a144781`)

Dependencies (checked against their LICENSE files):
- `@sqlite.org/sqlite-wasm` 3.55.0-build1: wrapper Apache-2.0, bundled SQLite public domain.
- `kysely` 0.29.10 (`~0.29`): MIT.

Environment: headless Chromium via Playwright 1.66, against the **preview (production) build**, no COOP/COEP headers, `crossOriginIsolated: false`, with the youtube-nocookie iframe on the same page.

| Check | Result |
|---|---|
| Init without isolation | "Storage ready: opfs-sahpool (SQLite 3.55.0)" |
| Persistence | Count survives `page.reload()` |
| Export | 16384 bytes, header `"SQLite format 3\0"` |
| `navigator.storage.persist()` | "not granted" (headless has no site engagement) |
| Second tab | Refused in ~150 ms (fails fast as `init-failed`, not a timeout); page shows the "open in another tab" message |
| After second tab | Second tab closed, first tab reloaded: Count 2 (intact), then Count 3 (writable) |

Second-tab error, verbatim:
`NoModificationAllowedError: Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.`

Tests:
- `tests/e2e/db-spike.spec.ts`: three tests (no isolation + iframe + reload; export header; second tab locked, then intact and writable). QA ran them with `--repeat-each=3`: no flakes, and no external hosts other than `www.youtube-nocookie.com`.
- `tests/unit/db/kysely-dialect.test.ts`: SQL and params, `BEGIN`/`COMMIT`/`ROLLBACK`, and serialized concurrent transactions. Also `client.test.ts` (timeout, error mapping) and `spike-messages.test.ts`.
- Bundling: SQLite (909 KB wasm) is only in the worker chunk; no Vite config changes were needed.

**Browsers checked:** Chromium (headless) only. Firefox and Safari were not available in the cloud environment.

## Consequences

- **One-tab rule.** The SAH pool holds exclusive sync access handles, so only one tab can open the DB. A second tab gets `init-failed` quickly and must show the friendly "open in another tab" message, never clear or retry with `clearOnInit`. No cross-tab coordination (BroadcastChannel, Web Locks) is in scope for the MVP.
- **Backup flow is required, not optional.** `storage.persist()` may not be granted, so eviction or "clear site data" can wipe progress (R10). The weekly backup reminder and last-backup indicator (D5) must ship. As built in Week 2 (Settings screen):
  - **Export:** `pool.exportFile` → `singing-coach-backup-YYYY-MM-DD.sqlite`, dated by the learner's local day. The spike page keeps the undated name.
  - **Validated import:** before anything is written, `importBackup` checks the SQLite header and reads the backup's schema version from an in-memory copy (`inspectBytes`; the live file is not touched). A file that isn't SQLite, is damaged, has no schema version, or has a newer schema than this app is turned down with a `BackupError`, and the data stays as it is. An older schema is upgraded by `migrate()` after the import.
  - **Import write:** sqlite-wasm 3.55's `importDb` overwrites the existing pool file **in place**. A short write truncates it to nothing, and a throwing write leaves it half-written. So the worker closes the database, keeps a copy of the current bytes (`exportFile`), imports, and on failure writes the previous bytes back before reporting the original error as `query-failed` (`replaceFile` in `src/db/replace-file.ts`). It reopens the file either way.
  - **Known limit (accepted for the MVP):** if the restore write fails as well (for example, the disk is still full), the file can still end up empty or damaged, and the reopen would build an empty schema. Closing this gap needs the import staged in a second pool file and swapped in. This is not worth the extra worker code for one learner with small files and a backup he has just chosen. Revisit if reversal trigger 3 (data loss) is ever seen, or as part of any import rework. The import also holds a second copy of the database in memory while it runs (small for this app).
  - **Repo signature:** spec §8.2 writes `exportBackup(): Promise<Blob>; importBackup(file: File): Promise<void>`. The `Repo` uses `Uint8Array` both ways, because the worker, the test client and Dexie all deal in bytes. The UI turns them into a `Blob` for download and reads a `File` into bytes. This refines the signature without changing its meaning; no §0 decision is affected.
- **Production `Repo` follow-ups:** all done in Week 2.
  - Done: on init timeout, the client calls `worker.terminate()`, so a late-opening worker cannot keep holding the lock.
  - Done: a worker error maps to `init-failed` only while `open` is pending, and to `query-failed` after a successful open.
  - Done: end-to-end import test (`tests/e2e/settings.spec.ts`: export, change, import, reload, data restored), plus a unit test for the restore in `tests/unit/db/replace-file.test.ts`.
  - Done: the spike route is lazy-loaded (`React.lazy`), so Kysely and the spike are out of the main bundle.
- **Reload race.** The SAH pool has a known race on reload: the old page's worker may not have released its handles when the new worker installs the VFS. The production client retries `open` once, 300 ms after an `init-failed` answer, **without** `clearOnInit`, which keeps the no-wipe rule. A real second tab therefore takes about 300 ms longer to show the locked message. The spike's Chromium e2e reload passed 3/3 without a retry.
- **Open timeout covers the worker open only.** `client.open()` applies the 5 s timeout to each worker open attempt alone and calls `navigator.storage.persist()` afterwards: Firefox may prompt for persistence, and a slow answer must not look like a lock. `open()` waits at most 500 ms for `persist()`, then reports `persisted: false` and leaves the request running. A grant that arrives later is not reflected until the next open.
- **Every init failure shows the "open in another tab" message.** A browser with no OPFS, or with storage turned off (for example some private modes), also fails as `init-failed`, so the learner is told to close other tabs when that won't help. This is accepted for the MVP. Owner TODO 1 (Firefox and Safari) should note which message appears there; if a browser without OPFS shows up, tell the two cases apart before relying on the Dexie fallback.
- **Dexie fallback cost** stays low as long as all callers go through `Repo` and nothing outside `src/db/` touches SQL or Kysely directly.
- Minor known limits: `numAffectedRows` is stale on SELECTs (unused by Kysely); `lastInsertRowid` loses precision above 2^53 (acceptable).

## Owner TODOs (before this ADR covers all browsers)

1. **Firefox and Safari** (plan Task 10 Step 6): run `npm run build && npm run preview`, open `#/spike/db` in each, and repeat the flow: Storage ready, Add one twice, reload (Count 2), Export backup, open a second tab (locked message), close it and reload the first (data intact). Record results here.
2. **Deployed site** (plan Task 11 Step 4): open `https://jamesmarcooo.github.io/singing-coach-ai/#/spike/db` and confirm "Storage ready".

## Alternatives considered

- **Dexie (IndexedDB):** works everywhere and multi-tab, but loses SQL, the §8.1 schema as-is, and the single-file `.sqlite` export. Kept as fallback.
- **SQLite-wasm on the plain `opfs` VFS:** needs `SharedArrayBuffer`, hence COOP/COEP; ruled out by §5.4.
- **Adding COOP/COEP headers (e.g. a service-worker shim):** breaks the YouTube embed and fights GitHub Pages; ruled out by §5.4 and the plan.
- **In-memory SQLite plus periodic IndexedDB snapshots:** risks losing recent writes and adds complexity for one developer; not needed given the result.
