// The app's only way to stored data: UI and domain code use `Repo`, never SQL or Kysely.
import { Kysely, sql } from "kysely";
import { BackupError } from "./backup-error";
import type { DbClient } from "./client";
import { WorkerSqliteDialect } from "./kysely-dialect";
import { migrate, MIGRATIONS } from "./migrate";
import type { DB, ProfileTable } from "./schema";

export { BackupError };

export type Level = "L0" | "L1" | "L2" | "L3" | "L4" | "L5";
export type Settings = {
  micDeviceId?: string;
  noiseFloorDb?: number;
  timbre?: "soft" | "pure";
  firstRunDoneAt?: string;
  lastBackupAt?: string;
};
export type Profile = {
  birthYear: number | null;
  sex: string | null;
  region: string | null;
  languages: string | null;
  speakingMidi: number | null;
  level: Level;
  createdAt: string;
};
export type NewAttempt = {
  sessionId: number;
  kind: "exercise" | "song" | "range" | "baseline";
  exerciseId?: string;
  startedAt: string;
  durationMs: number;
  score?: number;
  hitRate?: number;
  meanAbsCents?: number;
  biasCents?: number;
  stabilitySdCents?: number;
  params?: Record<string, unknown>;
};
/**
 * One scored target note. `startMs` and `onsetMs` are ms from the start of the attempt's first
 * reference tone (for the baseline's P1: the listening window opens when the 1000 ms tone ends, so
 * startMs ≈ 1000); `durMs` is the scored window's length.
 */
export type NewNoteEvent = {
  targetMidi: number;
  startMs: number;
  durMs: number;
  score: number;
  meanCents?: number;
  sdCents?: number;
  onsetMs?: number;
};
export type Baseline = {
  id: number;
  sessionId: number;
  matchHitRate: number;
  matchMeanAbsCents: number | null;
  discriminationThresholdCents: number;
  createdAt: string;
};

export interface Repo {
  settings: {
    get<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
    set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
  };
  profile: {
    get(): Promise<Profile | null>;
    upsert(patch: Partial<Profile>): Promise<Profile>;
  };
  sessions: {
    start(levelAtStart: Level, deviceLabel?: string): Promise<number>;
    markWarmupDone(id: number): Promise<void>;
    addVoicedSeconds(id: number, seconds: number): Promise<void>;
    end(id: number): Promise<void>;
    /**
     * When the latest completed warm-up ended (H2): the latest `started_at + duration_ms` of a
     * W-card attempt in a session, finished or not, with `warmup_done = 1`; null if none.
     */
    lastWarmupDoneAt(): Promise<string | null>;
  };
  attempts: {
    /** Stores the attempt and its note events in one transaction. Returns the attempt id. */
    add(a: NewAttempt, notes?: readonly NewNoteEvent[]): Promise<number>;
  };
  baselines: {
    save(b: Omit<Baseline, "id" | "createdAt">): Promise<number>;
    /** The newest baseline whose session was ended; an unfinished run does not count. */
    latestCompleted(): Promise<Baseline | null>;
  };
  exportBackup(): Promise<Uint8Array>;
  /**
   * Replaces all stored data with the backup. Rejects with BackupError, leaving the data as it
   * is, if the file isn't a backup this version of the app can read. If writing the backup
   * fails, the client puts the previous data back before rejecting (see `replaceFile`).
   */
  importBackup(bytes: Uint8Array): Promise<void>;
}

const now = () => new Date().toISOString();

/** The warm-up cards' exercise ids (spec §3.2 W1–W4). */
const WARMUP_CARD_IDS = ["W1", "W2", "W3", "W4"] as const;

/** The first 16 bytes of every SQLite database file. */
const SQLITE_HEADER = "SQLite format 3\0";

async function checkBackup(client: Pick<DbClient, "inspectBytes">, bytes: Uint8Array) {
  if (String.fromCharCode(...bytes.subarray(0, SQLITE_HEADER.length)) !== SQLITE_HEADER) {
    throw new BackupError("not-sqlite");
  }
  let version: number | null;
  try {
    ({ schemaVersion: version } = await client.inspectBytes(bytes));
  } catch {
    throw new BackupError("corrupt");
  }
  if (version === null || version < 1) throw new BackupError("corrupt");
  if (version > MIGRATIONS.at(-1)!.version) throw new BackupError("newer-schema");
}

function parseSetting(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

function toProfile(row: Omit<ProfileTable, "level"> & { level: string }): Profile {
  return {
    birthYear: row.birth_year,
    sex: row.sex,
    region: row.region,
    languages: row.languages,
    speakingMidi: row.speaking_midi,
    level: row.level as Level,
    createdAt: row.created_at,
  };
}

function toProfileColumns(patch: Partial<Profile>) {
  // Kysely leaves out columns whose value is undefined.
  return {
    birth_year: patch.birthYear,
    sex: patch.sex,
    region: patch.region,
    languages: patch.languages,
    speaking_midi: patch.speakingMidi,
    level: patch.level,
    created_at: patch.createdAt,
  };
}

/** Migrates the database, then returns the repository over it. Call once per client. */
export async function createSqliteRepo(
  client: Pick<DbClient, "query" | "exportBytes" | "importBytes" | "inspectBytes">,
): Promise<Repo> {
  const db = new Kysely<DB>({ dialect: new WorkerSqliteDialect(client) });
  await migrate(db);

  async function getProfile(conn: Kysely<DB>): Promise<Profile | null> {
    const row = await conn.selectFrom("profile").selectAll().executeTakeFirst();
    return row ? toProfile(row) : null;
  }

  return {
    settings: {
      async get<K extends keyof Settings>(key: K) {
        const row = await db
          .selectFrom("settings")
          .select("value")
          .where("key", "=", key)
          .executeTakeFirst();
        return row ? (parseSetting(row.value) as Settings[K] | undefined) : undefined;
      },
      async set(key, value) {
        if (value === undefined) {
          await db.deleteFrom("settings").where("key", "=", key).execute();
          return;
        }
        const json = JSON.stringify(value);
        await db
          .insertInto("settings")
          .values({ key, value: json })
          .onConflict((oc) => oc.column("key").doUpdateSet({ value: json }))
          .execute();
      },
    },

    profile: {
      get: () => getProfile(db),
      upsert(patch) {
        return db.transaction().execute(async (trx) => {
          const columns = toProfileColumns(patch);
          if (!(await getProfile(trx))) {
            await trx
              .insertInto("profile")
              .values({
                id: 1,
                birth_year: columns.birth_year ?? null,
                sex: columns.sex ?? null,
                region: columns.region ?? null,
                languages: columns.languages ?? null,
                speaking_midi: columns.speaking_midi ?? null,
                level: columns.level ?? "L0",
                created_at: columns.created_at ?? now(),
              })
              .execute();
          } else if (Object.values(columns).some((value) => value !== undefined)) {
            await trx.updateTable("profile").set(columns).where("id", "=", 1).execute();
          }
          return (await getProfile(trx))!;
        });
      },
    },

    sessions: {
      async start(levelAtStart, deviceLabel) {
        const row = await db
          .insertInto("session")
          .values({
            started_at: now(),
            level_at_start: levelAtStart,
            device_label: deviceLabel ?? null,
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        return row.id;
      },
      async markWarmupDone(id) {
        await db.updateTable("session").set({ warmup_done: 1 }).where("id", "=", id).execute();
      },
      async addVoicedSeconds(id, seconds) {
        await db
          .updateTable("session")
          .set({ voiced_seconds: sql<number>`voiced_seconds + ${seconds}` })
          .where("id", "=", id)
          .execute();
      },
      async end(id) {
        await db.updateTable("session").set({ ended_at: now() }).where("id", "=", id).execute();
      },
      async lastWarmupDoneAt() {
        const row = await db
          .selectFrom("attempt")
          .innerJoin("session", "session.id", "attempt.session_id")
          .select(["attempt.started_at", "attempt.duration_ms"])
          .where("session.warmup_done", "=", 1)
          .where("attempt.exercise_id", "in", WARMUP_CARD_IDS)
          .orderBy(sql`julianday(attempt.started_at) + attempt.duration_ms / 86400000.0`, "desc")
          .limit(1)
          .executeTakeFirst();
        if (!row) return null;
        return new Date(Date.parse(row.started_at) + row.duration_ms).toISOString();
      },
    },

    attempts: {
      add(a, notes = []) {
        return db.transaction().execute(async (trx) => {
          const { id } = await trx
            .insertInto("attempt")
            .values({
              session_id: a.sessionId,
              kind: a.kind,
              exercise_id: a.exerciseId ?? null,
              started_at: a.startedAt,
              duration_ms: a.durationMs,
              score: a.score ?? null,
              hit_rate: a.hitRate ?? null,
              mean_abs_cents: a.meanAbsCents ?? null,
              bias_cents: a.biasCents ?? null,
              stability_sd_cents: a.stabilitySdCents ?? null,
              params: JSON.stringify(a.params ?? {}),
            })
            .returning("id")
            .executeTakeFirstOrThrow();
          for (const n of notes) {
            await trx
              .insertInto("note_event")
              .values({
                attempt_id: id,
                target_midi: n.targetMidi,
                start_ms: n.startMs,
                dur_ms: n.durMs,
                score: n.score,
                mean_cents: n.meanCents ?? null,
                sd_cents: n.sdCents ?? null,
                onset_ms: n.onsetMs ?? null,
              })
              .execute();
          }
          return id;
        });
      },
    },

    baselines: {
      async save(b) {
        const row = await db
          .insertInto("baseline")
          .values({
            session_id: b.sessionId,
            match_hit_rate: b.matchHitRate,
            match_mean_abs_cents: b.matchMeanAbsCents,
            discrimination_threshold_cents: b.discriminationThresholdCents,
            created_at: now(),
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        return row.id;
      },
      async latestCompleted() {
        const row = await db
          .selectFrom("baseline")
          .innerJoin("session", "session.id", "baseline.session_id")
          .selectAll("baseline")
          .where("session.ended_at", "is not", null)
          .orderBy("baseline.created_at", "desc")
          .orderBy("baseline.id", "desc")
          .limit(1)
          .executeTakeFirst();
        if (!row) return null;
        // save() is the only writer and requires these two numbers.
        return {
          id: row.id,
          sessionId: row.session_id!,
          matchHitRate: row.match_hit_rate!,
          matchMeanAbsCents: row.match_mean_abs_cents,
          discriminationThresholdCents: row.discrimination_threshold_cents!,
          createdAt: row.created_at,
        };
      },
    },

    // Export and import go around Kysely, so they hold its connection: no transaction can then be
    // half-way through while the file is read or replaced.
    exportBackup: () => db.connection().execute(() => client.exportBytes()),
    async importBackup(bytes) {
      await checkBackup(client, bytes);
      await db.connection().execute(async (conn) => {
        try {
          await client.importBytes(bytes);
        } catch (err) {
          // The client restores the previous data when an import fails, and reopens the file
          // either way, which turns foreign keys off again. Migrating turns them back on. If
          // migrating fails too, the import error is still the one to report.
          await migrate(conn).catch(() => {});
          throw err;
        }
        // Turns foreign keys on for the new connection, and upgrades an older backup.
        await migrate(conn);
      });
    },
  };
}
