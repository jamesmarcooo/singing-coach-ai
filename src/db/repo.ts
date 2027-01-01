// The app's only way to stored data: UI and domain code use `Repo`, never SQL or Kysely.
import { Kysely, sql } from "kysely";
import { BackupError } from "./backup-error";
import type { DbClient } from "./client";
import { WorkerSqliteDialect } from "./kysely-dialect";
import { migrate, MIGRATIONS } from "./migrate";
import type { DB, ProfileTable } from "./schema";
import type { MidiRange, RangeAnalysis } from "../domain/range/analyse";
import type { VoiceTypeGuess, VoiceTypeId } from "../domain/range/voice-type";
import { applyEvents, decay, type NoteStat } from "../domain/voice-model/model";

export { BackupError };

export type Level = "L0" | "L1" | "L2" | "L3" | "L4" | "L5";
export type Settings = {
  micDeviceId?: string;
  noiseFloorDb?: number;
  timbre?: "soft" | "pure";
  firstRunDoneAt?: string;
  lastBackupAt?: string;
  /** ISO time the voice model's weekly decay was last applied up to (migration 0002). */
  voiceModelDecayedAt?: string;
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
  range: {
    /**
     * Saves a completed range test in ONE transaction: the range_result row, the attempts and
     * their note events, the note_stats updates (the events applied to the stored rows; notes with
     * no row start at their prior from this analysis) and profile.speaking_midi. Call it only when
     * the test completes: an abandoned test writes nothing. Returns the range_result id.
     *
     * A weekly decay that is due (as in `voiceModel.load`) is applied in the same transaction
     * before the events, so the fresh evidence is never decayed as old. `nowIso` (default: the
     * clock) stamps created_at, lastSeen and the decay. Throws, writing nothing, if an attempt's
     * sessionId isn't `sessionId`.
     */
    saveCompleted(input: SaveRangeInput): Promise<number>;
    /** The newest range result whose session was ended; an unfinished run does not count. */
    latest(): Promise<StoredRangeResult | null>;
  };
  voiceModel: {
    /**
     * The per-semitone stats. Applies the weekly decay lazily: ×0.97 per whole week since
     * settings.voiceModelDecayedAt, persisted with the timestamp advanced by those weeks, in one
     * transaction. A missing, unreadable or future timestamp is set to `nowIso` with no decay.
     */
    load(nowIso: string): Promise<Map<number, NoteStat>>;
  };
  exportBackup(): Promise<Uint8Array>;
  /**
   * Replaces all stored data with the backup. Rejects with BackupError, leaving the data as it
   * is, if the file isn't a backup this version of the app can read. If writing the backup
   * fails, the client puts the previous data back before rejecting (see `replaceFile`).
   */
  importBackup(bytes: Uint8Array): Promise<void>;
}

export type SaveRangeInput = {
  sessionId: number;
  analysis: RangeAnalysis;
  voiceType: VoiceTypeGuess;
  speakingMidi: number;
  attempts: readonly { attempt: NewAttempt; notes: readonly NewNoteEvent[] }[];
  /** ISO time of the save; defaults to the clock. */
  nowIso?: string;
};
export type StoredRangeResult = RangeAnalysis & { voiceType: VoiceTypeGuess; createdAt: string };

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

async function insertAttempt(
  conn: Kysely<DB>,
  a: NewAttempt,
  notes: readonly NewNoteEvent[],
): Promise<number> {
  const { id } = await conn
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
    await conn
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
}

// --- Range results and the voice model (Week 3, Task 5) ---

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const VOICE_TYPES: readonly string[] = ["bass", "baritone", "tenor"] satisfies VoiceTypeId[];

/** The §8.1 summary columns: ("baritone", "likely"), ("baritone|tenor", "between"), (null, "none"). */
function voiceTypeSummary(v: VoiceTypeGuess): {
  voice_type: string | null;
  voice_type_confidence: string;
} {
  switch (v.kind) {
    case "likely":
      return { voice_type: v.type, voice_type_confidence: "likely" };
    case "between":
      return { voice_type: v.types.join("|"), voice_type_confidence: "between" };
    default:
      return { voice_type: null, voice_type_confidence: "none" };
  }
}

const isVoiceType = (x: unknown): x is VoiceTypeId =>
  typeof x === "string" && VOICE_TYPES.includes(x);

/** The stored JSON as a VoiceTypeGuess (extra fields such as distances dropped); "none" if unreadable. */
function parseVoiceType(json: string | null): VoiceTypeGuess {
  const v = json === null ? undefined : (parseSetting(json) as Record<string, unknown> | undefined);
  if (v?.kind === "likely" && isVoiceType(v.type)) return { kind: "likely", type: v.type };
  if (v?.kind === "between" && Array.isArray(v.types) && v.types.length === 2) {
    const [a, b] = v.types as unknown[];
    if (isVoiceType(a) && isVoiceType(b)) return { kind: "between", types: [a, b] };
  }
  return { kind: "none" };
}

function toRange(low: number | null, high: number | null): MidiRange | null {
  return low === null || high === null ? null : { low, high };
}

function toComfortableSource(value: string | null): RangeAnalysis["comfortableSource"] {
  return value === "sustains" || value === "fallback" ? value : null;
}

async function readNoteStats(conn: Kysely<DB>): Promise<Map<number, NoteStat>> {
  const rows = await conn.selectFrom("note_stats").selectAll().orderBy("midi").execute();
  return new Map(
    rows.map((r) => [
      r.midi,
      {
        midi: r.midi,
        alpha: r.alpha,
        beta: r.beta,
        n: r.n,
        sumAbsCents: r.sum_abs_cents,
        biasCents: r.bias_cents,
        lastSeen: r.last_seen,
      },
    ]),
  );
}

async function writeNoteStat(conn: Kysely<DB>, s: NoteStat): Promise<void> {
  const columns = {
    alpha: s.alpha,
    beta: s.beta,
    n: s.n,
    sum_abs_cents: s.sumAbsCents,
    bias_cents: s.biasCents,
    last_seen: s.lastSeen,
  };
  await conn
    .insertInto("note_stats")
    .values({ midi: s.midi, ...columns })
    .onConflict((oc) => oc.column("midi").doUpdateSet(columns))
    .execute();
}

async function readSetting<K extends keyof Settings>(
  conn: Kysely<DB>,
  key: K,
): Promise<Settings[K] | undefined> {
  const row = await conn
    .selectFrom("settings")
    .select("value")
    .where("key", "=", key)
    .executeTakeFirst();
  return row ? (parseSetting(row.value) as Settings[K] | undefined) : undefined;
}

async function writeSetting<K extends keyof Settings>(
  conn: Kysely<DB>,
  key: K,
  value: Settings[K],
): Promise<void> {
  if (value === undefined) {
    await conn.deleteFrom("settings").where("key", "=", key).execute();
    return;
  }
  const json = JSON.stringify(value);
  await conn
    .insertInto("settings")
    .values({ key, value: json })
    .onConflict((oc) => oc.column("key").doUpdateSet({ value: json }))
    .execute();
}

/**
 * The voice model's lazy weekly decay; run it inside a transaction. Returns the stats as they now
 * stand. With a whole week or more since settings.voiceModelDecayedAt, α and β decay once per
 * week and the stamp advances by those weeks only, so the remainder counts towards the next decay.
 * A missing, unreadable or future stamp (a clock that went backwards) is set to `nowIso`, with no
 * decay.
 */
async function decayIfDue(conn: Kysely<DB>, nowIso: string): Promise<Map<number, NoteStat>> {
  const stats = await readNoteStats(conn);
  const stamp = await readSetting(conn, "voiceModelDecayedAt");
  const since = typeof stamp === "string" ? Date.parse(stamp) : Number.NaN;
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(since) || since > nowMs) {
    await writeSetting(conn, "voiceModelDecayedAt", nowIso);
    return stats;
  }
  const weeks = Math.floor((nowMs - since) / WEEK_MS);
  if (!(weeks >= 1)) return stats;
  const decayed = decay(stats, weeks);
  for (const stat of decayed.values()) await writeNoteStat(conn, stat);
  await writeSetting(conn, "voiceModelDecayedAt", new Date(since + weeks * WEEK_MS).toISOString());
  return decayed;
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

  /** Creates the profile row (with defaults) or patches it. Run it inside a transaction. */
  async function writeProfile(conn: Kysely<DB>, patch: Partial<Profile>): Promise<void> {
    const columns = toProfileColumns(patch);
    if (!(await getProfile(conn))) {
      await conn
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
      await conn.updateTable("profile").set(columns).where("id", "=", 1).execute();
    }
  }

  return {
    settings: {
      get: (key) => readSetting(db, key),
      set: (key, value) => writeSetting(db, key, value),
    },

    profile: {
      get: () => getProfile(db),
      upsert(patch) {
        return db.transaction().execute(async (trx) => {
          await writeProfile(trx, patch);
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
        return db.transaction().execute((trx) => insertAttempt(trx, a, notes));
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

    // --- Range results and the voice model (Week 3, Task 5) ---

    range: {
      saveCompleted(input) {
        return db.transaction().execute(async (trx) => {
          if (input.attempts.some((a) => a.attempt.sessionId !== input.sessionId)) {
            throw new Error("saveCompleted: every attempt must belong to the range test's session");
          }
          const createdAt = input.nowIso ?? now();
          const { analysis } = input;
          const { id } = await trx
            .insertInto("range_result")
            .values({
              session_id: input.sessionId,
              full_low_midi: analysis.full?.low ?? null,
              full_high_midi: analysis.full?.high ?? null,
              comf_low_midi: analysis.comfortable?.low ?? null,
              comf_high_midi: analysis.comfortable?.high ?? null,
              ...voiceTypeSummary(input.voiceType),
              voice_type_json: JSON.stringify(input.voiceType),
              comfortable_source: analysis.comfortableSource,
              created_at: createdAt,
            })
            .returning("id")
            .executeTakeFirstOrThrow();

          // Range sustains are never octave-folded, so every note event updates the model. A due
          // decay goes first, so the new events are never decayed as old evidence.
          const stored = await decayIfDue(trx, createdAt);
          const updated = applyEvents(
            stored,
            input.attempts.flatMap((a) => a.notes),
            { comfortable: analysis.comfortable, full: analysis.full },
            createdAt,
          );
          for (const [midi, stat] of updated) {
            if (stat !== stored.get(midi)) await writeNoteStat(trx, stat);
          }

          await writeProfile(trx, { speakingMidi: input.speakingMidi });

          for (const { attempt, notes } of input.attempts) await insertAttempt(trx, attempt, notes);
          return id;
        });
      },
      async latest() {
        const row = await db
          .selectFrom("range_result")
          .innerJoin("session", "session.id", "range_result.session_id")
          .selectAll("range_result")
          .where("session.ended_at", "is not", null)
          .orderBy("range_result.created_at", "desc")
          .orderBy("range_result.id", "desc")
          .limit(1)
          .executeTakeFirst();
        if (!row) return null;
        return {
          full: toRange(row.full_low_midi, row.full_high_midi),
          comfortable: toRange(row.comf_low_midi, row.comf_high_midi),
          comfortableSource: toComfortableSource(row.comfortable_source),
          voiceType: parseVoiceType(row.voice_type_json),
          createdAt: row.created_at,
        };
      },
    },

    voiceModel: {
      load(nowIso) {
        return db.transaction().execute((trx) => decayIfDue(trx, nowIso));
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
