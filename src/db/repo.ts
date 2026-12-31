// The app's only way to stored data: UI and domain code use `Repo`, never SQL or Kysely.
import { Kysely, sql } from "kysely";
import type { DbClient } from "./client";
import { WorkerSqliteDialect } from "./kysely-dialect";
import { migrate } from "./migrate";
import type { DB, ProfileTable } from "./schema";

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
    /** `started_at` of the latest session, finished or not, that had a warm-up. */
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
  /** Replaces all stored data with the backup. */
  importBackup(bytes: Uint8Array): Promise<void>;
}

const now = () => new Date().toISOString();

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
  client: Pick<DbClient, "query" | "exportBytes" | "importBytes">,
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
        return row ? (JSON.parse(row.value) as Settings[K]) : undefined;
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
          .selectFrom("session")
          .select("started_at")
          .where("warmup_done", "=", 1)
          .orderBy("started_at", "desc")
          .limit(1)
          .executeTakeFirst();
        return row?.started_at ?? null;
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
    importBackup(bytes) {
      return db.connection().execute(async (conn) => {
        // Task 4 validates the file (BackupError, inspect op) before anything is replaced.
        try {
          await client.importBytes(bytes);
        } finally {
          // Even a failed import reopens the file, which turns foreign keys off again;
          // migrating also upgrades an older backup.
          await migrate(conn);
        }
      });
    },
  };
}
