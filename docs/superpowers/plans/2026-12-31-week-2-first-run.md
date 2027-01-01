# Week 2: First Run — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first-run journey J1 works end to end. A new learner is welcomed, checks the mic and room, warms up, hums a comfortable note, takes the 5-tone pitch-match baseline and the higher/lower listening check, and sees an encouraging result. Everything is saved in the browser database, which can be exported and imported.

**Architecture:**
- **Data track:** the §8.1 core schema as migration v1; a `Repo` built on Kysely over the existing worker client (`src/db/client.ts`, `WorkerSqliteDialect`); one shared DB instance per tab; the ADR-0001 follow-ups.
- **Audio track:** `AudioEngine` gains noise-floor measurement and tone muting; a `ToneGenerator` plays reference notes on the engine's `AudioContext`.
- **Domain:** pure functions for match scoring, the listening staircase and the comfortable-pitch capture.
- **UI:** screens wire it all together behind hash routes, with a small base stylesheet. All learner copy lives in `src/ui/i18n/en.ts`.

**Tech Stack:** as built in Week 1 (Vite 8, React 19, TS 6.0, Vitest 5, Playwright 1.66, Kysely 0.29, `@sqlite.org/sqlite-wasm` 3.55, which also runs in Node for tests).

**Spec:** `docs/superpowers/specs/2026-12-30-singing-coach-ai-design.md`. This plan covers §13 week 2: M1, M4, M5, M6, M13 (export/import), the core of §8.1, and journey J1 (§2.3) minus the taste round (S2, week 6). Also read `docs/adr/0001-browser-storage.md` (its Consequences are required work here) and `docs/adr/0002-live-pitch-engine.md`.

## Prerequisites

- **PR #6** (jump guard, voice-following view) is merged into `main` before this plan starts. Tasks 5 and 6 rely on its `PitchEngine` behaviour.
- Commit identity in every session: `git config user.name "jamesmarcooo"` and `git config user.email "87766126+jamesmarcooo@users.noreply.github.com"`.
- Cloud sessions run e2e with `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` and `--trace off`. GitHub Actions is blocked by account billing, so local runs are the evidence.

## Global Constraints

- Everything in Week 1's Global Constraints still holds: Node ≥ 22.18, TS `~6.0.3`, permissive licences, mic constraints all `false`, no COOP/COEP, no allocations in the worklet, no new external hosts, and no copyrighted audio.
- **Copy:** every learner-facing string lives in `src/ui/i18n/en.ts`, follows spec §3.4, and is approved by `voice-coach`.
  - Banned: "tone deaf", "bad", "wrong", "terrible", "failure", "can't sing". Never red.
  - Cents appear only where a string says "Advanced".
- **Health rules** (§3.5):
  - **H1:** skipping the warm-up asks once, exactly: "Voices like a warm-up. Skip anyway?"
  - **H2:** record when a warm-up was completed (`session.warmup_done` plus attempt timestamps), so Week 3 can lock the range test.
  - **H6:** W4 is offered again as an optional cool-down on the result screen.
  - **H9:** nothing rewards loudness.
- **Baseline (P1)** uses level L0 scoring:
  - **±100 cents, octave-folded**; a hit is a run of in-tolerance voiced frames spanning **≥ 0.5 s**, inside a **4 s** listening window that starts when the tone ends.
  - **5 tones** at `root + [0, +2, −3, +4, −1]` semitones, where `root` is the rounded median of the comfortable-pitch capture, clamped to MIDI 45–57 (A2–A3).
- **Listening check (E1)** is a 2-down/1-up staircase:
  - start at **200 cents**, floor **10**, ceiling **400**;
  - two correct answers in a row → ×0.7; a wrong answer → ×1.4;
  - stop after **8 reversals** or **30 trials**;
  - threshold = geometric mean of the last **6** reversal deltas, or of all reversals if fewer than 6, or the current delta if there are none;
  - each trial: tone 600 ms, gap 400 ms, tone 600 ms; base note = `root` + a random whole number in [−3, 3].
- **Tones:**
  - play in the learner's octave (never transpose up to a "piano middle C" register), at gain **0.25** with a **10 ms** attack and release;
  - timbres: `soft` (default: triangle mixed 70/30 with a sawtooth through a 2.5 kHz low-pass) and `pure` (sine);
  - the mic is **muted from tone start until tone end + 80 ms** (§3.2 M4).
- **Mic check:** measure the noise floor over **2 s** as the median `rms` of frames. Warn when it's above **−45 dBFS** (M1). Remember the device ID and the noise floor in settings.
- **Data:**
  - all SQL and Kysely stay inside `src/db/`; UI and domain code use `Repo` only;
  - **one `DbClient` per tab** (the SAH pool is exclusive); never use `clearOnInit`;
  - schema changes are new numbered migrations, never edits to old ones.
- **Determinism:** random choices take an injectable `rng: () => number`. With `?debug=1&seed=<n>`, the app uses a seeded PRNG (reuse mulberry32 from `tests/support/signals.ts` by moving it to `src/domain/random.ts`).

## Review Focus

1. **A tab closed or reloaded mid-baseline.** An unfinished session (`ended_at IS NULL`) never counts as a completed baseline. The next launch restarts the first run cleanly, and nothing crashes on a half-written session. → Task 2 test `unfinished sessions are ignored`; Task 10 e2e `reload mid-baseline restarts cleanly`.
2. **Silence during a pitch-match tone** (learner too shy, or mic muted). The 4 s window ends as a gentle miss, and the flow moves on; it never hangs waiting for a voice. → Task 7 test `silence is a miss`; Task 9 e2e with `silence.wav`.
3. **Importing a file that isn't a valid backup** (random file, or a newer schema). It's rejected with a clear message, and current data is untouched. → Task 4 tests `rejects non-SQLite file` and `rejects newer schema`.
4. **The mic is lost during the mic check** (unplugged, or permission revoked). The check shows guidance and can be retried. → Task 6 e2e `mic loss during check shows guidance`.
5. **A second tab opened during the first run.** It shows the "open in another tab" message, and the first tab's data is intact. → Task 3 e2e `second tab of the app shows locked message`.

## File map

| Path | Responsibility | Task |
|---|---|---|
| `src/db/migrations/0001_core.ts`, `src/db/migrate.ts`, `src/db/schema.ts` | Schema v1 (DDL), migration runner, Kysely table types | 1 |
| `tests/support/node-sqlite-client.ts` | In-memory `QueryClient` for Node tests | 1 |
| `src/db/repo.ts`, `src/db/db-instance.ts`, `src/db/client.ts` (modify) | `Repo` + `createSqliteRepo`, shared per-tab instance, ADR-0001 follow-ups | 2 |
| `src/ui/styles.css`, `src/ui/App.tsx`, `src/ui/RepoProvider.tsx`, `src/ui/screens/Home.tsx`, `src/ui/screens/Welcome.tsx` | Base styles, routes, first-run redirect, DB-locked screen | 3 |
| `src/ui/screens/Settings.tsx` | Backup export/import, timbre, device (M13, M15 subset) | 4 |
| `src/audio/engine.ts` (modify), `src/audio/tone.ts` | Noise floor, muting, `ToneGenerator` | 5 |
| `src/ui/screens/MicCheck.tsx` | M1 mic and room check | 6 |
| `src/domain/random.ts`, `src/domain/exercises/match.ts`, `src/domain/exercises/staircase.ts`, `src/domain/exercises/comfortable.ts` | Pure scoring and staircase | 7 |
| `src/domain/exercises/warmups.json`, `src/domain/exercises/types.ts`, `src/ui/screens/Warmup.tsx`, `src/ui/session.ts` | W1–W4 flow, session lifecycle, voiced-time counter | 8 |
| `src/ui/screens/Baseline.tsx`, `src/ui/screens/BaselineResult.tsx`, `src/domain/exercises/baseline-copy.ts` | Comfortable pitch → P1×5 → E1 → result | 9 |
| `tests/e2e/first-run.spec.ts`, `README.md`, `CLAUDE.md` | J1 end to end, docs | 10 |

**Ordering and parallelism:**
- **Data track:** 1 → 2 → 3 → 4.
- **Audio/domain track:** 5 → 6, and 7, all independent of the data track.
- **Joining:** 8 → 9 → 10 need both tracks.
- Suggested split: one session for Tasks 1–4 and one for Tasks 5–7, run in parallel; then one session for Tasks 8–10 once both are merged. Expect small conflicts in `src/ui/App.tsx` and `src/ui/i18n/en.ts`; keep both sides.

---

### Task 1: Schema v1, migration runner and a Node test client

**Files:**
- Create: `src/db/migrations/0001_core.ts`, `src/db/migrate.ts`, `src/db/schema.ts`, `tests/support/node-sqlite-client.ts`
- Test: `tests/unit/db/migrate.test.ts`

**Interfaces:**
- Consumes: `QueryClient` / `WorkerSqliteDialect` (`src/db/kysely-dialect.ts`); `@sqlite.org/sqlite-wasm` in Node (`sqlite3.oo1.DB(":memory:")`, `db.exec({ sql, bind, rowMode: "object", returnValue: "resultRows" })`, `db.changes()`).
- Produces:

  ```ts
  // schema.ts — Kysely table types for every table in 0001 (column names exactly as spec §8.1)
  export interface DB { schema_migrations: …; settings: …; profile: …; session: …; attempt: …;
                        note_event: …; note_stats: …; range_result: …; baseline: … }
  // migrations/0001_core.ts
  export const version = 1; export const statements: readonly string[];  // CREATE TABLE/INDEX
  // migrate.ts
  export const MIGRATIONS: readonly { version: number; statements: readonly string[] }[];
  export async function migrate(db: Kysely<DB>): Promise<{ from: number; to: number }>;
  export async function schemaVersion(db: Kysely<DB>): Promise<number>;   // 0 when empty
  // tests/support/node-sqlite-client.ts
  export async function createNodeSqliteClient(): Promise<QueryClient & Pick<DbClient, "exportBytes" | "importBytes" | "inspectBytes"> & { close(): void }>;
  // exportBytes: sqlite3.capi.sqlite3_js_db_export; importBytes: deserialize into the in-memory DB; inspectBytes: as Task 4
  ```

- `0001_core` contains exactly the spec §8.1 DDL for `schema_migrations`, `settings`, `profile`, `session`, `attempt`, `note_event`, `pitch_trace`, `note_stats`, `range_result` and `baseline`, plus their indexes. Song tables (`song_override`, `user_song`, `chart`, `media_source`, `taste_*`, `recommendation_log`) and `coach_summary` come in later weeks' migrations.

- [x] **Step 1: Write the failing tests.**
  - `migrates an empty database to v1`: `migrate()` returns `{ from: 0, to: 1 }`; `sqlite_master` lists the 10 tables; `schema_migrations` has one row with version 1.
  - `is idempotent`: a second `migrate()` returns `{ from: 1, to: 1 }` and changes nothing.
  - `runs each migration in one transaction`: a migration whose second statement is invalid SQL leaves `schemaVersion() === 0` and creates no tables (use a test-only migrations list via an optional `migrations` parameter).
  - `enforces foreign keys`: `PRAGMA foreign_keys = ON` is set by `migrate`. Deleting a `session` cascades to its `attempt` rows.
- [x] **Step 2: Run the tests.** `npx vitest run tests/unit/db/migrate.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the DDL, the types, the runner (one Kysely transaction per migration, recording `applied_at` as an ISO string) and the Node client (wraps an in-memory `oo1.DB`, mapping to `QueryOut`).
- [x] **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Add schema v1 migrations and an in-memory SQLite test client"`

---

### Task 2: `Repo`, the shared DB instance, and the ADR-0001 follow-ups

**Files:**
- Create: `src/db/repo.ts`, `src/db/db-instance.ts`
- Modify: `src/db/client.ts`, `src/ui/screens/DbSpike.tsx` (use the shared instance)
- Test: `tests/unit/db/repo.test.ts`, `tests/unit/db/client.test.ts`, `tests/e2e/db-spike.spec.ts` (add import test)

**Interfaces:**
- Consumes: Task 1 (`DB`, `migrate`, `createNodeSqliteClient`); `DbClient` (`open`, `query`, `exportBytes`, `importBytes`).
- Produces:

  ```ts
  export type Level = "L0" | "L1" | "L2" | "L3" | "L4" | "L5";
  export type Settings = { micDeviceId?: string; noiseFloorDb?: number; timbre?: "soft" | "pure";
                           firstRunDoneAt?: string; lastBackupAt?: string };
  export type Profile = { birthYear: number | null; sex: string | null; region: string | null;
                          languages: string | null; speakingMidi: number | null; level: Level; createdAt: string };
  export type NewAttempt = { sessionId: number; kind: "exercise" | "song" | "range" | "baseline";
                             exerciseId?: string; startedAt: string; durationMs: number;
                             score?: number; hitRate?: number; meanAbsCents?: number; biasCents?: number;
                             stabilitySdCents?: number; params?: Record<string, unknown> };
  export type NewNoteEvent = { targetMidi: number; startMs: number; durMs: number; score: number;
                               meanCents?: number; sdCents?: number; onsetMs?: number };
  export type Baseline = { id: number; sessionId: number; matchHitRate: number; matchMeanAbsCents: number | null;
                           discriminationThresholdCents: number; createdAt: string };
  export interface Repo {
    settings: { get<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
                set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> };
    profile: { get(): Promise<Profile | null>; upsert(patch: Partial<Profile>): Promise<Profile> };
    sessions: { start(levelAtStart: Level, deviceLabel?: string): Promise<number>;
                markWarmupDone(id: number): Promise<void>;
                addVoicedSeconds(id: number, seconds: number): Promise<void>;
                end(id: number): Promise<void>;
                lastWarmupDoneAt(): Promise<string | null> };     // latest finished-or-not session with warmup_done=1 → started_at
    attempts: { add(a: NewAttempt, notes?: readonly NewNoteEvent[]): Promise<number> };  // one transaction
    baselines: { save(b: Omit<Baseline, "id" | "createdAt">): Promise<number>;
                 latestCompleted(): Promise<Baseline | null> };   // only from sessions with ended_at set
    exportBackup(): Promise<Uint8Array>;
    importBackup(bytes: Uint8Array): Promise<void>;                // validates, then replaces; see Task 4
  }
  export async function createSqliteRepo(client: Pick<DbClient, "query" | "exportBytes" | "importBytes">): Promise<Repo>; // runs migrate()
  // db-instance.ts — the tab's single DB
  export type AppDb = { client: DbClient; repo: Repo; info: OpenInfo & { persisted: boolean } };
  export function getAppDb(): Promise<AppDb>;   // memoised; opens once
  ```

- **`client.ts` changes** (the ADR-0001 Consequences):
  - on `init-timeout`, call `worker.terminate()`;
  - a worker `error` event maps to `init-failed` only while `open` is pending, and to `query-failed` afterwards;
  - `open()` retries **once** after **300 ms** when the first attempt fails with `init-failed`, without `clearOnInit`.

- [x] **Step 1: Write the failing repo tests** against `createNodeSqliteClient()`:
  - `settings round-trip`: set then get `timbre`, `noiseFloorDb`; an unknown key returns `undefined`.
  - `profile upsert creates then patches`: the first upsert creates the row with defaults (`level "L0"`); a second upsert changes only the given fields.
  - `attempt with note events is atomic`: if a note event violates a constraint, neither the attempt nor any note event is stored.
  - `unfinished sessions are ignored` (Review Focus 1): a baseline saved for a session without `end()` is not returned by `latestCompleted()`; after `end()`, it is.
  - `lastWarmupDoneAt` returns the `started_at` of the latest session with `warmup_done = 1`, or `null`.
- [x] **Step 2: Write the failing client tests** with a fake `Worker`:
  - a timeout calls `terminate()`;
  - an `error` event after a successful open rejects pending queries with `query-failed`, not `init-failed`;
  - a first `init-failed` followed by success opens on the second try, and the open request is sent exactly twice.
- [x] **Step 3: Run the tests.** Expected: FAIL.
- [x] **Step 4: Implement** `repo.ts`, `db-instance.ts` and the client changes. Point `DbSpike` at `getAppDb()` (its `spike_counter` table lives beside the core tables).
- [x] **Step 5: Add an e2e test** in `tests/e2e/db-spike.spec.ts`: `import restores a backup`. Count 2 → export → Add one (3) → import the exported file → reload → "Count: 2".
- [x] **Step 6: Run the tests.** `npm test && npx playwright test tests/e2e/db-spike.spec.ts`. Expected: PASS.
- [x] **Step 7: Commit.** `git commit -m "Add Repo over Kysely with a shared per-tab DB and ADR-0001 follow-ups"`

---

### Task 3: App shell, base styles, first-run routing and the locked screen

**Files:**
- Create: `src/ui/styles.css`, `src/ui/RepoProvider.tsx`, `src/ui/screens/Home.tsx`, `src/ui/screens/Welcome.tsx`
- Modify: `src/ui/App.tsx`, `src/main.tsx`, `src/ui/i18n/en.ts`
- Test: `tests/e2e/shell.spec.ts`

**Interfaces:**
- Consumes: `getAppDb()` (Task 2); existing `LivePitch`, `DbSpike`.
- Produces:

  ```ts
  export function useRepo(): Repo;                 // throws if used outside a ready RepoProvider
  export function RepoProvider(props: { children: ReactNode }): JSX.Element;  // loading → ready | locked | error screens
  export function navigate(hash: `#/${string}`): void;
  ```

  - Routes: `#/` Home, `#/welcome`, `#/practice` (LivePitch), `#/settings`, `#/mic-check`, `#/warmup`, `#/baseline`, `#/baseline/result`, and `#/spike/db` (loaded with `React.lazy`).
  - Screens for Tasks 4–9 start as stubs rendering their title.
  - First-run redirect: on `#/` or `#/practice`, if `settings.firstRunDoneAt` is unset, go to `#/welcome`.
  - **Home:** "Free practice" → `#/practice`; "Settings" → `#/settings`; "Redo the first-run check" → `#/welcome`.
  - **Welcome:** the §2.3 J1 promise copy, and a "Let's start" button → `#/mic-check`.
- **Styles:**
  - system font stack, 18 px base, 720 px max-width centred column, 1.5 line height;
  - CSS variables `--zone-on` (green), `--zone-close` (amber), `--zone-far` (soft blue), `--ink`, `--muted`, `--surface`;
  - primary and secondary button styles with a visible focus ring;
  - a `.card` style;
  - respects `prefers-reduced-motion`;
  - **no red anywhere**.
- **Copy to add** (voice-coach approves):
  - `welcomeTitle`: "Let's find your voice"
  - `welcomeBody`: "We'll find *your* notes, not judge them. This takes about 6 minutes: a quick mic check, a gentle warm-up, then a few short listening and singing games."
  - `letsStart`: "Let's start"
  - `homeFreePractice`: "Free practice"
  - `homeSettings`: "Settings"
  - `homeRedoFirstRun`: "Redo the first-run check"
  - `dbLocked`: "Your saved progress is open in another tab. Close that tab, then reload this one."
  - `dbError`: "Something stopped your saved progress from opening. Reload to try again."

- [x] **Step 1: Write the failing e2e tests.**
  - `fresh visit goes to welcome`: `goto("/")` lands on `#/welcome` with `welcomeTitle`; "Let's start" → `#/mic-check`.
  - `home after first run`: run `settings.set("firstRunDoneAt", …)` via a debug hook, reload → Home shows the three actions; "Free practice" shows the LivePitch Start button.
  - `second tab of the app shows locked message` (Review Focus 5): with tab 1 ready, tab 2 shows `en.dbLocked` within 7 s, and tab 1 still works.
  - `no red`: for every route, no element has a computed colour or background with R > 180, G < 100 and B < 100.
- [x] **Step 2: Run the tests.** Expected: FAIL.
- [x] **Step 3: Implement** the files above. Extend the debug hook with `repo` (only with `?debug=1`).
- [x] **Step 4: Run the tests.** `npm run test:e2e`. Expected: PASS, and all Week 1 e2e tests still pass (update any route that moved: LivePitch is now `#/practice`).
- [x] **Step 5: Voice-coach review** of the new strings. Apply its edits; tests reference `en.*`, not literals.
- [x] **Step 6: Commit.** `git commit -m "Add app shell, base styles, first-run routing and DB-locked screen"`

---

### Task 4: Settings screen with backup export and import (M13)

**Files:**
- Create: `src/ui/screens/Settings.tsx`
- Modify: `src/db/repo.ts` (import validation), `src/db/protocol.ts`, `src/db/worker.ts`, `src/db/client.ts` (new `inspect` op), `tests/support/node-sqlite-client.ts`, `src/ui/i18n/en.ts`
- Test: `tests/unit/db/backup.test.ts`, `tests/e2e/settings.spec.ts`

**Interfaces:**
- Consumes: `useRepo()`, `Repo.exportBackup/importBackup`, `settings`.
- Produces:
  - `export class BackupError extends Error { code: "not-sqlite" | "newer-schema" | "corrupt" }`. `importBackup` throws it **before** touching current data.
  - A new worker op `{ id, op: "inspect", bytes }` → `{ schemaVersion: number | null }`. It deserialises the bytes into a scratch in-memory DB (never the SAH-pool file) and reads `MAX(version)` from `schema_migrations`; `null` means the table is missing. On failure it returns error code `query-failed`.
  - `DbClient.inspectBytes(bytes: Uint8Array): Promise<{ schemaVersion: number | null }>`, implemented by the Node test client as well.
- **Validation:**
  - the first 16 bytes are `"SQLite format 3\0"`, otherwise `not-sqlite`;
  - `inspectBytes` → a version above the app's latest migration is `newer-schema`;
  - `schemaVersion: null` or a failed inspect is `corrupt`;
  - only then call `client.importBytes`, then `migrate()` (older backups are upgraded).
- **Screen:**
  - "Export backup" downloads `singing-coach-backup-YYYY-MM-DD.sqlite` and sets `settings.lastBackupAt`. The screen shows "Last backup: <date>" or "No backup yet".
  - "Import backup" (file input, `.sqlite`) asks to confirm "This replaces your current progress with the backup." On success, reload; on `BackupError`, show the matching message.
  - Timbre radio buttons `soft` / `pure` (saved to settings).
  - "Delete all my data" is **not** in this week.

- [x] **Step 1: Write the failing tests.**
  - Unit (Node client):
    - `rejects non-SQLite file` → `not-sqlite`, and existing rows are unchanged;
    - `rejects newer schema` (build a DB whose `schema_migrations` has version 99) → `newer-schema`, and existing rows are unchanged;
    - `accepts own export and upgrades older backups` (a v1 export → import → `schemaVersion() === latest`).
  - E2E:
    - `export then import restores data`: profile `speakingMidi` 50 → export → upsert 60 → import the file → after reload it's 50;
    - `bad file shows message`: importing a `.txt` renamed `.sqlite` shows the `not-sqlite` copy;
    - `last backup shows after export`.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Copy** (voice-coach approves):
  - `exportBackup` "Export backup"; `importBackup` "Import backup"
  - `lastBackup(d)` "Last backup: {d}"; `noBackupYet` "No backup yet"
  - `importConfirm` "This replaces your current progress with the backup. Continue?"
  - `backupNotSqlite` "That file isn't a Singing Coach backup."
  - `backupNewer` "That backup is from a newer version of the app. Update the app, then try again."
  - `backupCorrupt` "That backup couldn't be read. Your current progress is unchanged."
  - `timbreLabel` "Reference tone"; `timbreSoft` "Soft (voice-like)"; `timbrePure` "Pure"
- [x] **Step 6: Commit.** `git commit -m "Add settings screen with validated backup export and import"`

---

### Task 5: Engine noise floor, tone muting and `ToneGenerator`

**Files:**
- Create: `src/audio/tone.ts`
- Modify: `src/audio/engine.ts`, `src/debug.ts`
- Test: `tests/unit/audio/tone.test.ts`, `tests/e2e/tone.spec.ts`

**Interfaces:**
- Consumes: the existing `AudioEngine`, `createPitchEngine` (`setNoiseFloor`, `reset`).
- Produces:

  ```ts
  // engine.ts additions
  interface AudioEngine {
    setNoiseFloor(db: number): void; // applies min(db, NOISE_FLOOR_CAP_DB = -60), so the gate is ≤ −48 dBFS (amended after the final review, I1; ADR-0002 D13)
    measureNoiseFloor(ms?: number /*2000*/): Promise<number>; // median rms (dBFS) of frames over ms; does not change the floor
    muteBetween(fromCtxTime: number, toCtxTime: number): void; // frames with emittedAt in [from, to] are emitted unvoiced (midi null); PitchEngine.reset() at the first muted frame
    pending(): Promise<void> | null; // added in Task 5: the start in flight, so a tone can wait for it and register its mute
  }
  // tone.ts
  export type Timbre = "soft" | "pure";
  export type ToneSchedule = { startAt: number; endAt: number; muteUntil: number };  // ctx seconds; muteUntil = endAt + 0.08
  export function toneSchedule(now: number, ms: number, leadSec?: number /*0.05*/): ToneSchedule;
  // Amended after the final review (I2): play/playPair resolve with what they scheduled, so Task 9
  // can use endAt as scoreMatch's windowStart. muted = played on the engine's running context with
  // the mic mute registered there, i.e. the times are on the same clock as EngineFrame.t/emittedAt;
  // false = a private context with an unrelated clock.
  export type PlayedTone = ToneSchedule & { muted: boolean };
  export type PlayedPair = { first: PlayedTone; second: PlayedTone }; // same context, same muted
  export interface ToneGenerator {
    play(midi: number, ms: number, timbre?: Timbre): Promise<PlayedTone>;  // resolves at endAt
    playPair(a: number, b: number, opts?: { toneMs?: number /*600*/; gapMs?: number /*400*/; timbre?: Timbre }): Promise<PlayedPair>; // resolves at second.endAt
  }
  export function createToneGenerator(engine: AudioEngine): ToneGenerator; // uses engine.context while running, else a private AudioContext
  ```

- [x] **Step 1: Write the failing unit tests** for `toneSchedule(10, 600)`: `startAt 10.05`, `endAt 10.65`, `muteUntil 10.73`.
- [x] **Step 2: Write the failing e2e tests** (fake mic `tone-224hz.wav`, `?debug=1`):
  - `tone mutes the mic`: start the engine, wait until frames are voiced, `tone.play(45, 600)`. Every frame with `emittedAt` in `[startAt, muteUntil]` is unvoiced, and voiced frames resume within 300 ms after `muteUntil`.
  - `noise floor measurement`: with `silence.wav`, `measureNoiseFloor(1000)` ≤ −100; with `tone-224hz.wav`, it is > −45.
- [x] **Step 3: Run the tests.** Expected: FAIL.
- [x] **Step 4: Implement.**
  - Tone graph: oscillator(s) → (soft: 2.5 kHz low-pass) → gain envelope (0 → 0.25 over 10 ms, hold, → 0 over 10 ms) → `ctx.destination`.
  - Mute windows live in the engine's main-thread frame handler; the worklet is not touched.
  - Expose `tone` on the debug hook.
- [x] **Step 5: Run the tests.** Expected: PASS. Also rerun `tests/e2e/latency.spec.ts`; the gate must still pass.
- [x] **Step 6: Commit.** `git commit -m "Add noise-floor measurement, tone muting and ToneGenerator"`

---

### Task 6: Mic and room check screen (M1)

**Files:**
- Create: `src/ui/screens/MicCheck.tsx`
- Modify: `src/ui/i18n/en.ts`
- Test: `tests/e2e/mic-check.spec.ts`

**Interfaces:**
- Consumes: `audioEngine` (`start({deviceId})`, `measureNoiseFloor`, `setNoiseFloor`, `onFrame`, `onState`), `useRepo().settings`, `navigator.mediaDevices.enumerateDevices()`.
- **Flow:**
  1. "Start mic check" (user gesture) starts the engine with the saved `micDeviceId`, if any.
  2. A live level meter shows `rms` mapped from −90 to 0 dBFS. A device `<select>` lists the `audioinput` devices, with labels available after permission; changing it restarts the engine on that device and saves `micDeviceId`.
  3. "Now stay quiet for 2 seconds": `measureNoiseFloor(2000)` → `setNoiseFloor` → save `noiseFloorDb`.
  4. If the floor is above −45 dBFS, show the noisy-room tip; the learner may continue anyway.
  5. A headphones tip, then "Continue" → `#/warmup`.
  - Mic errors use the existing `micDenied` / `micMissing` / `micUnknown` copy, with "Try again".
- **Copy** (voice-coach approves):
  - `micCheckTitle` "Mic check"; `micCheckStart` "Start mic check"
  - `micCheckLevel` "Say something: the bar should move."
  - `micCheckQuiet` "Now stay quiet for 2 seconds…"
  - `micCheckNoisy` "It's a bit noisy here. Headphones and a quieter spot will help, but you can carry on."
  - `micCheckGood` "Sounds good."
  - `micCheckHeadphones` "Tip: wired earphones work best, and you'll need them for songs later."
  - `micDeviceLabel` "Microphone"; `continue` "Continue"; `tryAgain` "Try again"

- [x] **Step 1: Write the failing e2e tests.**
  - `quiet room passes` (`silence.wav`): Start → after the quiet step, `micCheckGood` shows, `settings.noiseFloorDb` ≤ −100, and Continue → `#/warmup`.
  - `noisy room warns but continues` (`tone-224hz.wav`): `micCheckNoisy` shows and Continue is enabled.
  - `mic loss during check shows guidance` (Review Focus 4): after Start, stop the track through the debug hook → `micUnknown` and "Try again"; "Try again" restarts the check.
  - `denied shows guidance`: a stubbed `getUserMedia` rejects `NotAllowedError` → `micDenied`.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Voice-coach review** of the copy. **Step 6: Commit.** `git commit -m "Add mic and room check screen"`

---

### Task 7: Pure domain: match scoring, staircase, comfortable pitch

**Files:**
- Create: `src/domain/random.ts`, `src/domain/exercises/match.ts`, `src/domain/exercises/staircase.ts`, `src/domain/exercises/comfortable.ts`
- Modify: `tests/support/signals.ts` (import mulberry32 from `src/domain/random.ts`)
- Test: `tests/unit/exercises/match.test.ts`, `tests/unit/exercises/staircase.test.ts`, `tests/unit/exercises/comfortable.test.ts`

**Interfaces:**
- Consumes: `EngineFrame`, `foldCents`.
- Produces:

  ```ts
  export function mulberry32(seed: number): () => number;
  export type MatchResult = { hit: boolean; timeToHitSec: number | null; meanAbsCents: number | null; voicedSec: number };
  export function scoreMatch(frames: readonly EngineFrame[], targetMidi: number,
    opts: { tolCents?: number /*100*/; octaveFold?: boolean /*true*/; holdSec?: number /*0.5*/; windowStart: number; windowSec?: number /*4*/; maxGapSec?: number /*0.03*/ }): MatchResult;
  // meanAbsCents over voiced frames in the window (folded when octaveFold); timeToHitSec = time from windowStart to the start of the first qualifying run
  export type StaircaseTrial = { baseMidi: number; deltaCents: number; higherFirst: boolean };
  export interface Staircase { next(): StaircaseTrial; answer(saidFirstHigher: boolean): void; readonly done: boolean;
                               readonly trials: number; readonly reversals: readonly number[]; thresholdCents(): number }
  export function createStaircase(opts: { rootMidi: number; rng: () => number; startCents?: 200; minCents?: 10;
    maxCents?: 400; down?: 0.7; up?: 1.4; reversalsToStop?: 8; maxTrials?: 30; thresholdReversals?: 6 }): Staircase;
  export function comfortableRoot(frames: readonly EngineFrame[], opts?: { minVoicedSec?: number /*1.0*/ }): number | null;
  // rounded median voiced MIDI, clamped to 45–57; null if voiced time < minVoicedSec
  ```

  - A reversal is recorded when the direction of the delta change flips (down → up or up → down), using the delta **before** the change.
  - `next()` throws once `done`.

- [x] **Step 1: Write the failing tests.** Frames are synthetic at a 128/48000 s hop.
  - `scoreMatch`:
    - 0.6 s within +40 cents → `hit`, with `timeToHitSec` ≈ the run start;
    - 0.4 s within tolerance → no hit;
    - a run broken by a 50 ms unvoiced gap counts as two runs (neither qualifies if each is < 0.5 s), while a 20 ms gap does not break it;
    - +1230 cents with `octaveFold` → hit; with `octaveFold: false` → no hit;
    - `silence is a miss` (Review Focus 2): no voiced frames → `{ hit: false, timeToHitSec: null, meanAbsCents: null, voicedSec: 0 }`;
    - frames outside `[windowStart, windowStart + 4]` are ignored.
  - Staircase:
    - always correct → delta follows 200, 200, 140, 140, 98, … down to the 10-cent floor;
    - always wrong → it rises ×1.4 to the 400 ceiling;
    - stops at 8 reversals or 30 trials;
    - `thresholdCents()` is the geometric mean of the last 6 reversals (hand-built sequence);
    - with a fixed `rng`, trials are reproducible, and `baseMidi` stays in root ± 3.
  - `comfortableRoot`: 2 s at MIDI 50.4 → 50; a median of 40 → clamped to 45; 0.5 s voiced → `null`.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Add match scoring, listening staircase and comfortable-pitch capture"`

---

### Task 8: Warm-up flow (M5), session lifecycle and voiced time

**Files:**
- Create: `src/domain/exercises/types.ts`, `src/domain/exercises/warmups.json`, `src/ui/session.ts`, `src/ui/screens/Warmup.tsx`
- Modify: `src/ui/i18n/en.ts`
- Test: `tests/unit/exercises/warmups.test.ts`, `tests/e2e/warmup.spec.ts`

**Interfaces:**
- Consumes: `useRepo()` (`sessions.*`, `attempts.add`), `audioEngine.onFrame`, `PitchLine`, `FrameRing`.
- Produces:

  ```ts
  export type WarmupDef = { id: "W1" | "W2" | "W3" | "W4"; titleKey: keyof typeof en.warmups;
                            durationSec: number; showPitchLine: boolean; optional?: boolean };
  // warmups.json: W1 lip trills 45 s (pitch line), W2 humming glides 45 s (pitch line),
  // W3 straw phonation 45 s (pitch line, optional), W4 yawn-sigh 30 s (no pitch line)
  export function useSession(): { sessionId: number | null; begin(level: Level): Promise<number>; finish(): Promise<void> };
  // counts voiced EngineFrames × hop seconds and flushes to sessions.addVoicedSeconds every 5 s and on finish
  // src/debug.ts addition (used by Tasks 8–10 e2e):
  export function isFastMode(search?: string): boolean;  // true only with ?debug=1&fast=1; screens then shorten timed steps as each task states
  export function debugSeed(search?: string): number | null;  // ?debug=1&seed=<n>
  ```

- **Flow:**
  - One card per warm-up: title, instruction, countdown, an optional live pitch line, and Next / Skip this one.
  - "Skip warm-up" asks `warmupSkipConfirm` once (H1).
  - Finishing W1, W2 and W4 (W3 is optional) calls `markWarmupDone` and records one `attempt` (`kind "exercise"`, `exerciseId`, `durationMs`) per completed card. Then go to `#/baseline`.
  - Skipping goes to `#/baseline` without `markWarmupDone`.
- **Copy** (voice-coach approves; instructions are the coach's to finalise):
  - `warmups.W1` "Lip trills: blow through relaxed lips ('brrr') and slide gently up and down."
  - `warmups.W2` "Humming glides: hum 'mm' up five notes and back down."
  - `warmups.W3` "Straw slides (optional): hum through a straw and slide around."
  - `warmups.W4` "Yawn-sigh: start a gentle sigh high and let it fall."
  - `warmupTitle` "Warm-up"; `warmupSkip` "Skip warm-up"; `warmupSkipConfirm` "Voices like a warm-up. Skip anyway?"
  - `warmupNext` "Next"; `warmupSkipOne` "Skip this one"; `warmupDone` "Nice: your voice is warmed up."

- [x] **Step 1: Write the failing tests.**
  - Unit: `warmups.json` validates against `WarmupDef`; durations sum to 165 s; W3 is optional.
  - E2E (debug `?debug=1&fast=1` shortens every card to 1 s):
    - `completing warm-up records it`: start the session → finish all cards → `sessions.lastWarmupDoneAt()` is not null; 3 or 4 attempts are recorded; the next route is `#/baseline`.
    - `skip asks once`: Skip warm-up → confirm text visible → "Skip anyway" → `#/baseline`, with no warm-up recorded.
    - `voiced time accumulates`: with `tone-224hz.wav`, after the W1 card, `session.voiced_seconds` > 0.5.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Voice-coach review** (copy, durations, order). **Step 6: Commit.** `git commit -m "Add warm-up flow with session lifecycle and voiced-time tracking"`

---

### Task 9: Baseline flow and result (M6)

**Files:**
- Create: `src/ui/screens/Baseline.tsx`, `src/ui/screens/BaselineResult.tsx`, `src/domain/exercises/baseline-copy.ts`
- Modify: `src/ui/i18n/en.ts`
- Test: `tests/unit/exercises/baseline-copy.test.ts`, `tests/e2e/baseline.spec.ts`

**Interfaces:**
- Consumes: Task 5 `createToneGenerator`; Task 7 (`comfortableRoot`, `scoreMatch`, `createStaircase`, `mulberry32`); `useSession`; `useRepo()` (`profile.upsert`, `attempts.add`, `baselines.save`, `sessions.end`, `settings.set`).
- Produces:

  ```ts
  export function discriminationWords(cents: number): string;  // plain words for the threshold (spec §3.4: no cents in main copy)
  // ≤ 25 → en.thresholdQuarter; ≤ 50 → en.thresholdHalf; ≤ 100 → en.thresholdStep; else en.thresholdMore
  export function matchSummary(hits: number, total: number): string; // en.matchSummary(hits, total) + encouragement variant by hits (0–1, 2–3, 4–5)
  ```

- **Flow** (engine running; a session already begun by the warm-up or begun here):
  1. **Comfortable note:** "Hum any comfortable note for 3 seconds". Collect frames for 3 s → `comfortableRoot`. If `null`, ask again, at most twice, then fall back to MIDI 50 (the note D3). Save `profile.speakingMidi`.
  2. **Pitch match ×5:** for each target in `root + [0, +2, −3, +4, −1]`:
     - play the tone (1000 ms), then "Your turn" for the 4 s window, scoring with `scoreMatch`;
     - live pitch line visible, with zone colours as in LivePitch;
     - store one `attempt` (`kind "baseline"`, `exerciseId "P1"`, `hitRate` 0/1, `meanAbsCents`, params `{ targetMidi, tolCents: 100 }`) with one `note_event`.
  3. **Listening check:** a staircase with `rng = mulberry32(seed)` (seed from `?seed`, else `Date.now()`). Each trial calls `playPair` and shows the buttons "First was higher" / "Second was higher". The mic isn't scored here.
  4. **Save:** `baselines.save({ matchHitRate: hits/5, matchMeanAbsCents: mean over attempts with voiced frames, or null, discriminationThresholdCents })` → `sessions.end` → `settings.set("firstRunDoneAt", now)` → `#/baseline/result`.
- **Result screen:**
  - `matchSummary` and `discriminationWords`, framed by `resultHeadline`;
  - an "Advanced" disclosure showing the threshold in cents and the mean cents;
  - an optional cool-down (W4) button (H6);
  - "Go to practice" → `#/practice`.
- **Copy** (voice-coach approves and may rewrite):
  - `baselineHum` "Hum any comfortable note for 3 seconds."
  - `baselineHumAgain` "Let's try that once more: a relaxed hum, any note."
  - `baselineListen` "Listen…"; `baselineYourTurn` "Your turn: sing or hum it back."
  - `pairPrompt` "Which note was higher?"; `pairFirst` "First was higher"; `pairSecond` "Second was higher"
  - `resultHeadline` "Here's where you're starting"
  - `matchSummary(h, n)` "You matched {h} of {n} notes."
    - encouragement for 0–1: "That's a real starting point. Matching is a skill, and we'll build it step by step."
    - 2–3: "Good start: your voice is already finding notes."
    - 4–5: "Great ear-voice connection already!"
  - `thresholdQuarter` "You can hear pitch differences smaller than a quarter of a step. That's the hard part, and you have it."
  - `thresholdHalf` "You can hear differences of about half a step. That's a solid ear to build on."
  - `thresholdStep` "You can hear differences of about one step. Ears sharpen quickly with practice."
  - `thresholdMore` "Telling close notes apart takes practice for everyone. We'll train it together."
  - `advanced` "Advanced"; `coolDown` "Cool down (30 s)"; `goToPractice` "Go to practice"

- [x] **Step 1: Write the failing unit tests** for `discriminationWords` at 25, 26, 50, 51, 100, 101 and for the `matchSummary` variants at 0, 1, 2, 3, 4 and 5 (the text comes from `en`).
- [x] **Step 2: Write the failing e2e tests** (`?debug=1&fast=1&seed=1`, where fast shortens the listening windows to 1.5 s and the hum capture to 1.5 s):
  - `baseline with a constant A3 voice` (`tone-224hz.wav`):
    - hum capture → root 57 → targets 57, 59, 54, 61, 56 → exactly 1 hit (only 57 is within ±100 cents of 224 Hz once folded) → result shows `matchSummary(1, 5)`;
    - clicking "First was higher" throughout ends the staircase in ≤ 30 trials;
    - a baseline row exists with `matchHitRate` 0.2, and `firstRunDoneAt` is set.
  - `silence during matching moves on` (`silence.wav`, Review Focus 2): the hum capture falls back to MIDI 50 after two retries; all 5 tones are misses; the flow reaches the result with `matchSummary(0, 5)`.
- [x] **Step 3: Run the tests.** Expected: FAIL. **Step 4: Implement.** **Step 5: Run the tests.** Expected: PASS.
- [x] **Step 6: Voice-coach review** of the whole baseline and result copy. Apply its edits.
- [x] **Step 7: Commit.** `git commit -m "Add pitch-match baseline, listening staircase and result screen"`

---

### Task 10: First-run journey end to end (J1) and docs

**Files:**
- Create: `tests/e2e/first-run.spec.ts`
- Modify: `README.md`, `CLAUDE.md` (Commands; note `?debug=1&fast=1&seed=n`)
- Test: `tests/e2e/first-run.spec.ts`

**Interfaces:**
- Consumes: everything above.

- [x] **Step 1: Write the failing e2e tests** (`?debug=1&fast=1&seed=1`, `tone-224hz.wav`):
  - `first run end to end`: `/` → Welcome → Let's start → Mic check (pass) → Warm-up (complete) → Baseline → Result → Go to practice → LivePitch. Reloading `/` lands on Home (not Welcome). The DB has exactly 1 session, ended, with `warmup_done = 1`.
  - `reload mid-baseline restarts cleanly` (Review Focus 1): reload during pitch-match tone 3 → `/` goes to Welcome again (`firstRunDoneAt` unset) and no completed baseline exists. Completing the run afterwards works.
- [x] **Step 2: Run the tests.** Expected: FAIL only where wiring is missing; fix the wiring.
- [x] **Step 3: Run the full suite.**
  - `npm run lint && npm run typecheck && npx prettier --check . && npm test && npm run test:e2e` all pass.
  - The Week 1 accuracy and latency gates still pass.
- [x] **Step 4: Voice-coach journey review.** Dispatch `voice-coach` to read `en.ts` and walk the J1 screens in order (from the e2e screenshots, `page.screenshot` at each step saved under `test-results/j1/`). It checks the emotional arc: early wins, no judgement, short steps. Apply its edits.
- [x] **Step 5: Docs.**
  - `README.md` "Use it": the first run, Free practice, Settings → backup.
  - `CLAUDE.md` Commands: the debug flags.
- [x] **Step 6: Commit.** `git commit -m "Wire the first-run journey end to end and update docs"`

---

## Execution notes (Tasks 8–10)

Where these notes and the task text above disagree, the notes record what was decided during execution.

### Rulings

1. **Card completion.** A warm-up card counts as completed when its countdown runs out (which enables Next). "Skip this one" advances without completing. `markWarmupDone` requires W1, W2 and W4 completed. Why: makes H2 meaningful. Cost if wrong: small UX change.
2. **Session store.** `useSession` state (session id, voiced-time counter) is a module-level store in `src/ui/session.ts`, so Warmup and Baseline share one session. Why: two routes need one session. Week 3 practice sessions should reuse it. Cost if wrong: low.
3. **Engine hand-over.** The engine stays running from warm-up into baseline. A screen that finds it stopped shows a Start button that starts it with the saved settings (I3). Why: mic and autoplay need a user gesture. Cost if wrong: low.
4. **Result-screen cool-down (H6).** A W4 card with no recording and no attempt row; the session has already ended. Why: the plan records nothing for it. Cost if wrong: low.
5. **`latency.spec.ts` is exempt from the `skipFirstRun` rule.** Why: keeps the gate conditions unchanged. Cost if wrong: trivial. `smoke.spec.ts` also opens `/` without `skipFirstRun`; it checks only the app header, so it is exempt too.
6. **Baseline save order.** `baselines.save`, then `appSession.finish()` (`sessions.end` and flush), then `firstRunDoneAt`, then the result. Why: keeps the plan's order. Cost if wrong: low.
7. **Baseline is the terminal owner.** Leaving mid-flow stops the engine and finishes the session (no baseline row, so it never counts). The engine is also stopped after the save. Why: no mic left on. Cost if wrong: low.
8. **A tone returning `muted: false` is treated as mic loss.** Why: never score on a foreign clock. Cost if wrong: low.
9. **No E1 attempt row.** The staircase result is stored only in the baseline row. Why: the plan lists no row. Cost if wrong: Week 3 may want one.
10. **Fast mode shortens only the listening window and hum capture (to 1.5 s).** Tones are unchanged. Why: plan text. Cost if wrong: slower e2e.
11. **Baseline readout shows neutral "Hearing you…" text, with no zone words or colour.** This deliberately departs from Task 9 Flow 2 ("zone colours as in LivePitch"), on the authority of `voice-coach`, which owns spec §3. Why: a screening must not coach or inflate the week-0 baseline. Cost if wrong: small UI change back.
12. **`voice-coach` journey asks.** Done now: `pairIntro`, listening progress, "N of 4" on warm-up cards, "Go to practice" above the cool-down. Deferred: the target lane in the singer's octave (it changes the Week 1 PitchLine/LivePitch layout, so it needs its own task) and a link to the result from Home (`voice-coach` said later). Cost if wrong: until the lane is fixed, an octave-off hum can read "Right on!" in practice while its line sits off the band.

### Parked for the owner

- `README.md` line 3 says "tone deaf" in the project description. Left as is: it is developer-facing text quoting the learner's belief (as `CLAUDE.md` does), not learner UI copy.

### Follow-ups for Week 3

- **Practice sessions (H4).** Free practice (LivePitch) opens no session, so H4 misses its voiced time. The mic is also on during the listening game, so talking there counts as voiced time (preferred fix: stop the engine before `pairIntro`).
- **Open sessions.** State which stats count sessions with no `ended_at`. Suggested: only ended sessions count for progress; all voiced seconds count for H4.
- **H2 timestamp.** `lastWarmupDoneAt()` returns the session's start, not the end of the warm-up. Use the latest W-card `started_at + duration_ms` from a session with `warmup_done = 1`.
- **Lane tolerance and octave.** `PitchLine` draws ±50 cents in one octave; the baseline scores ±100 cents in any octave. Add a `tolCents` prop and handle octave folding with Ruling 12's deferred lane ask.
- **Baseline data.** "Try again" after a mic loss can leave more than 5 P1 attempts in one session, so don't assume exactly 5. Define which baseline is "week 0": "Redo the welcome steps" adds rows, and if `settings.set` fails after `baselines.save`, the first run repeats.
- **Fallback mic.** The `fellBack` notice is not shown in Warmup, LivePitch or Baseline, so the saved noise floor may apply to a different mic (the −60 dBFS cap bounds the harm). Show the notice and suggest the mic check.
- **Domain imports UI copy.** `src/domain/exercises/` imports `src/ui/i18n/en`. Move `en.ts` to a neutral module before the coaching work.
- **Latency margin.** Solo p95 is 27.98 ms against the 30 ms gate (about 2 ms spare; max 30.88 ms in 2 of 5 runs). Follow ADR-0002 Evidence: log per-trial timings if p95 stays at 27.98 ms or above.
- **Before H2/H4 rely on them.** Retry a failed `begin()` in Warmup; don't show `warmupDone` when `markWarmupDone` fails; add an upper bound to the voiced-time e2e.

## Week-2 exit criteria (spec §13)

- [x] J1 works end to end on `localhost`, with copy approved by `voice-coach` (Task 10).
- [x] Baseline stored; export/import round-trips; DB migrations v1 with contract tests (Tasks 1, 2, 4, 9).
- [x] The Week 1 gates (accuracy, latency) still pass.
- [x] **Owner check:** do the first run on your own laptop with your voice, and tell us how the result screen felt.
  - Owner, after the first run on their own laptop: "it feels good and i just hope that the data there will be used personally for me to improve". Keep this goal in mind: the data stays on-device and exists to personalise the learner's own training.
