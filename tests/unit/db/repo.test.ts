import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSqliteRepo, type NewAttempt, type Repo } from "../../../src/db/repo";
import { createNodeSqliteClient } from "../../support/node-sqlite-client";

let client: Awaited<ReturnType<typeof createNodeSqliteClient>>;
let repo: Repo;

beforeEach(async () => {
  client = await createNodeSqliteClient();
  repo = await createSqliteRepo(client);
});

afterEach(() => client.close());

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return (await client.query(sql)).rows;
}

function attempt(sessionId: number): NewAttempt {
  return {
    sessionId,
    kind: "baseline",
    startedAt: "2026-12-31T10:00:00.000Z",
    durationMs: 4000,
  };
}

const note = { targetMidi: 50, startMs: 0, durMs: 500, score: 1 };

describe("settings", () => {
  it("settings round-trip", async () => {
    await repo.settings.set("timbre", "pure");
    await repo.settings.set("noiseFloorDb", -52.5);
    expect(await repo.settings.get("timbre")).toBe("pure");
    expect(await repo.settings.get("noiseFloorDb")).toBe(-52.5);
    expect(await repo.settings.get("micDeviceId")).toBeUndefined();

    await repo.settings.set("timbre", "soft");
    expect(await repo.settings.get("timbre")).toBe("soft");
    // Stored as JSON text.
    expect(await rows("SELECT value FROM settings WHERE key = 'timbre'")).toEqual([
      { value: '"soft"' },
    ]);
  });

  it("setting undefined removes the value", async () => {
    await repo.settings.set("micDeviceId", "abc");
    await repo.settings.set("micDeviceId", undefined);
    expect(await repo.settings.get("micDeviceId")).toBeUndefined();
  });
});

describe("profile", () => {
  it("profile upsert creates then patches", async () => {
    expect(await repo.profile.get()).toBeNull();

    const created = await repo.profile.upsert({ speakingMidi: 48.5 });
    expect(created).toEqual({
      birthYear: null,
      sex: null,
      region: null,
      languages: null,
      speakingMidi: 48.5,
      level: "L0",
      createdAt: expect.any(String),
    });

    const patched = await repo.profile.upsert({ languages: "en;fil", level: "L1" });
    expect(patched).toEqual({ ...created, languages: "en;fil", level: "L1" });
    expect(await repo.profile.upsert({})).toEqual(patched);
    expect(await repo.profile.get()).toEqual(patched);
    expect(await rows("SELECT id FROM profile")).toEqual([{ id: 1 }]);
  });
});

describe("sessions", () => {
  it("records warm-up, voiced time, device and end", async () => {
    const id = await repo.sessions.start("L0", "Built-in mic");
    await repo.sessions.markWarmupDone(id);
    await repo.sessions.addVoicedSeconds(id, 1.5);
    await repo.sessions.addVoicedSeconds(id, 2);
    await repo.sessions.end(id);

    const [row] = await rows("SELECT * FROM session");
    expect(row).toMatchObject({
      id,
      level_at_start: "L0",
      warmup_done: 1,
      voiced_seconds: 3.5,
      device_label: "Built-in mic",
      started_at: expect.any(String),
      ended_at: expect.any(String),
    });
  });

  it("lastWarmupDoneAt returns the started_at of the latest warmed-up session", async () => {
    expect(await repo.sessions.lastWarmupDoneAt()).toBeNull();
    const first = await repo.sessions.start("L0");
    const second = await repo.sessions.start("L0");
    await repo.sessions.start("L0"); // latest, but no warm-up
    expect(await repo.sessions.lastWarmupDoneAt()).toBeNull();

    await client.query("UPDATE session SET started_at = ? WHERE id = ?", [
      "2026-12-31T09:00:00.000Z",
      first,
    ]);
    await client.query("UPDATE session SET started_at = ? WHERE id = ?", [
      "2026-12-31T10:00:00.000Z",
      second,
    ]);
    await repo.sessions.markWarmupDone(second);
    await repo.sessions.markWarmupDone(first);

    expect(await repo.sessions.lastWarmupDoneAt()).toBe("2026-12-31T10:00:00.000Z");
  });
});

describe("attempts", () => {
  it("stores the attempt with its note events", async () => {
    const sessionId = await repo.sessions.start("L0");
    const id = await repo.attempts.add(
      { ...attempt(sessionId), exerciseId: "P1", hitRate: 0.8, params: { toleranceCents: 100 } },
      [note, { ...note, targetMidi: 52, meanCents: -12, onsetMs: 300 }],
    );

    expect(await rows("SELECT * FROM attempt")).toEqual([
      expect.objectContaining({
        id,
        session_id: sessionId,
        kind: "baseline",
        exercise_id: "P1",
        hit_rate: 0.8,
        score: null,
        params: '{"toleranceCents":100}',
      }),
    ]);
    expect(await rows("SELECT * FROM note_event ORDER BY target_midi")).toEqual([
      expect.objectContaining({ attempt_id: id, target_midi: 50, mean_cents: null }),
      expect.objectContaining({ attempt_id: id, target_midi: 52, mean_cents: -12, onset_ms: 300 }),
    ]);
  });

  it("attempt with note events is atomic", async () => {
    const sessionId = await repo.sessions.start("L0");
    const invalid = { ...note, score: null as unknown as number };

    await expect(repo.attempts.add(attempt(sessionId), [note, invalid])).rejects.toThrow(
      /NOT NULL/,
    );

    expect(await rows("SELECT * FROM attempt")).toEqual([]);
    expect(await rows("SELECT * FROM note_event")).toEqual([]);
    // The connection is usable afterwards.
    await repo.attempts.add(attempt(sessionId), [note]);
    expect(await rows("SELECT * FROM attempt")).toHaveLength(1);
  });
});

describe("baselines", () => {
  const result = {
    matchHitRate: 0.6,
    matchMeanAbsCents: null,
    discriminationThresholdCents: 85,
  };

  it("unfinished sessions are ignored", async () => {
    const sessionId = await repo.sessions.start("L0");
    const id = await repo.baselines.save({ sessionId, ...result });
    expect(await repo.baselines.latestCompleted()).toBeNull();

    await repo.sessions.end(sessionId);

    expect(await repo.baselines.latestCompleted()).toEqual({
      id,
      sessionId,
      ...result,
      createdAt: expect.any(String),
    });
  });

  it("returns the newest baseline of a finished session", async () => {
    const first = await repo.sessions.start("L0");
    await repo.baselines.save({ sessionId: first, ...result });
    await repo.sessions.end(first);
    const second = await repo.sessions.start("L0");
    await repo.baselines.save({ sessionId: second, ...result, matchMeanAbsCents: 40 });
    await repo.sessions.end(second);
    const unfinished = await repo.sessions.start("L0");
    await repo.baselines.save({ sessionId: unfinished, ...result });

    expect(await repo.baselines.latestCompleted()).toMatchObject({
      sessionId: second,
      matchMeanAbsCents: 40,
    });
  });
});

describe("backup", () => {
  async function foreignKeys() {
    return (await rows("PRAGMA foreign_keys"))[0]?.foreign_keys;
  }

  it("restores an exported backup and keeps foreign keys on", async () => {
    await repo.settings.set("timbre", "pure");
    const bytes = await repo.exportBackup();
    await repo.settings.set("timbre", "soft");

    await repo.importBackup(bytes);

    expect(await repo.settings.get("timbre")).toBe("pure");
    expect(await foreignKeys()).toBe(1);
  });

  it("upgrades an older backup", async () => {
    const older = await createNodeSqliteClient();
    await older.query("CREATE TABLE spike_counter (id INTEGER PRIMARY KEY)");
    const bytes = await older.exportBytes();
    older.close();

    await repo.importBackup(bytes);

    await repo.settings.set("timbre", "pure");
    expect(await repo.settings.get("timbre")).toBe("pure");
  });

  it("keeps foreign keys on when the client fails to import", async () => {
    const failing = await createSqliteRepo({
      query: (sql, params) => client.query(sql, params),
      exportBytes: () => client.exportBytes(),
      async importBytes() {
        // Like the worker: a failed import still reopens the connection, resetting pragmas.
        await client.query("PRAGMA foreign_keys = OFF");
        throw new Error("import failed");
      },
    });

    await expect(failing.importBackup(new Uint8Array())).rejects.toThrow("import failed");

    expect(await foreignKeys()).toBe(1);
  });

  it("waits for a write in flight instead of replacing the file under it", async () => {
    const bytes = await repo.exportBackup();
    const sessionId = await repo.sessions.start("L0");

    await Promise.all([
      repo.attempts.add(attempt(sessionId), [note, note]),
      repo.importBackup(bytes),
    ]);

    expect(await rows("SELECT * FROM attempt")).toEqual([]);
    expect(await rows("SELECT * FROM note_event")).toEqual([]);
  });
});
