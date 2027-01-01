import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createSqliteRepo,
  type NewAttempt,
  type NewNoteEvent,
  type Repo,
} from "../../../src/db/repo";
import type { RangeAnalysis } from "../../../src/domain/range/analyse";
import type { VoiceTypeGuess } from "../../../src/domain/range/voice-type";
import { createNodeSqliteClient, type NodeSqliteClient } from "../../support/node-sqlite-client";

let client: NodeSqliteClient;
let repo: Repo;

beforeEach(async () => {
  client = await createNodeSqliteClient();
  repo = await createSqliteRepo(client);
});

afterEach(() => client.close());

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return (await client.query(sql)).rows;
}

const analysis: RangeAnalysis = {
  full: { low: 43, high: 66 },
  comfortable: { low: 48, high: 62 },
  comfortableSource: "sustains",
};
const likely: VoiceTypeGuess = { kind: "likely", type: "baritone" };

function rangeAttempt(sessionId: number, targetMidi: number): NewAttempt {
  return {
    sessionId,
    kind: "range",
    startedAt: "2027-01-01T10:00:00.000Z",
    durationMs: 4500,
    params: { phase: "up", targetMidi },
  };
}

function sustain(targetMidi: number, score: number, meanCents?: number): NewNoteEvent {
  return {
    targetMidi,
    startMs: 1000,
    durMs: 1500,
    score,
    ...(meanCents === undefined ? {} : { meanCents }),
  };
}

function input(
  sessionId: number,
  overrides: Partial<Parameters<Repo["range"]["saveCompleted"]>[0]> = {},
) {
  return {
    sessionId,
    analysis,
    voiceType: likely,
    speakingMidi: 52,
    attempts: [
      { attempt: rangeAttempt(sessionId, 52), notes: [sustain(52, 0.9, 10)] },
      { attempt: rangeAttempt(sessionId, 53), notes: [sustain(53, 0.9, -20)] },
      // A failure retried once: a miss, then a hit, on the same note.
      { attempt: rangeAttempt(sessionId, 64), notes: [sustain(64, 0.2)] },
      { attempt: rangeAttempt(sessionId, 64), notes: [sustain(64, 0.8, 30)] },
    ],
    ...overrides,
  };
}

async function noteStats() {
  return rows(
    "SELECT midi, alpha, beta, n, sum_abs_cents, bias_cents, last_seen FROM note_stats ORDER BY midi",
  );
}

describe("range.saveCompleted", () => {
  it("writes the result, attempts, note events, note_stats and speaking pitch together", async () => {
    const sessionId = await repo.sessions.start("L0");

    const id = await repo.range.saveCompleted(
      input(sessionId, {
        voiceType: {
          kind: "likely",
          type: "baritone",
          distances: { bass: 3, baritone: 2, tenor: 5 },
        } as VoiceTypeGuess,
      }),
    );

    expect(await rows("SELECT * FROM range_result")).toEqual([
      {
        id,
        session_id: sessionId,
        full_low_midi: 43,
        full_high_midi: 66,
        comf_low_midi: 48,
        comf_high_midi: 62,
        voice_type: "baritone",
        voice_type_confidence: "likely",
        created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        voice_type_json: JSON.stringify({
          kind: "likely",
          type: "baritone",
          distances: { bass: 3, baritone: 2, tenor: 5 },
        }),
        comfortable_source: "sustains",
      },
    ]);
    expect(await rows("SELECT session_id, kind, params FROM attempt ORDER BY id")).toEqual([
      { session_id: sessionId, kind: "range", params: '{"phase":"up","targetMidi":52}' },
      { session_id: sessionId, kind: "range", params: '{"phase":"up","targetMidi":53}' },
      { session_id: sessionId, kind: "range", params: '{"phase":"up","targetMidi":64}' },
      { session_id: sessionId, kind: "range", params: '{"phase":"up","targetMidi":64}' },
    ]);
    expect(await rows("SELECT target_midi, score FROM note_event ORDER BY rowid")).toEqual([
      { target_midi: 52, score: 0.9 },
      { target_midi: 53, score: 0.9 },
      { target_midi: 64, score: 0.2 },
      { target_midi: 64, score: 0.8 },
    ]);
    // Priors seeded by this analysis: 52 and 53 comfortable (3, 1); 64 in full only (1, 2).
    const stats = await noteStats();
    expect(stats).toEqual([
      {
        midi: 52,
        alpha: 4,
        beta: 1,
        n: 1,
        sum_abs_cents: 10,
        bias_cents: 10,
        last_seen: expect.any(String),
      },
      {
        midi: 53,
        alpha: 4,
        beta: 1,
        n: 1,
        sum_abs_cents: 20,
        bias_cents: -20,
        last_seen: expect.any(String),
      },
      {
        midi: 64,
        alpha: 2,
        beta: 3,
        n: 2,
        sum_abs_cents: 30,
        bias_cents: 30,
        last_seen: expect.any(String),
      },
    ]);
    const created = (await rows("SELECT created_at FROM range_result"))[0]!.created_at;
    expect(stats[0]!.last_seen).toBe(created);
    expect((await repo.profile.get())?.speakingMidi).toBe(52);
  });

  it("stores the voice-type summary for between and none", async () => {
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted(
      input(sessionId, { voiceType: { kind: "between", types: ["baritone", "tenor"] } }),
    );
    await repo.range.saveCompleted(
      input(sessionId, {
        analysis: { full: null, comfortable: null, comfortableSource: null },
        voiceType: { kind: "none" },
        attempts: [],
      }),
    );
    expect(
      await rows(
        "SELECT voice_type, voice_type_confidence, voice_type_json, comfortable_source, full_low_midi, comf_high_midi FROM range_result ORDER BY id",
      ),
    ).toEqual([
      {
        voice_type: "baritone|tenor",
        voice_type_confidence: "between",
        voice_type_json: '{"kind":"between","types":["baritone","tenor"]}',
        comfortable_source: "sustains",
        full_low_midi: 43,
        comf_high_midi: 62,
      },
      {
        voice_type: null,
        voice_type_confidence: "none",
        voice_type_json: '{"kind":"none"}',
        comfortable_source: null,
        full_low_midi: null,
        comf_high_midi: null,
      },
    ]);
  });

  it("applies new events to the stored note_stats rows, not to fresh priors", async () => {
    const sessionId = await repo.sessions.start("L0");
    await client.query(
      "INSERT INTO note_stats (midi, alpha, beta, sum_abs_cents, n, bias_cents, last_seen) VALUES (52, 10, 2, 40, 4, 5, '2026-12-01T00:00:00.000Z'), (70, 1, 1, 0, 0, 0, NULL)",
    );

    await repo.range.saveCompleted(input(sessionId));

    const stats = await noteStats();
    expect(stats[0]).toMatchObject({ midi: 52, alpha: 11, beta: 2, n: 5, sum_abs_cents: 50 });
    expect(stats[0]!.bias_cents).toBeCloseTo((5 * 4 + 10) / 5, 10);
    // A note with no events keeps its row untouched.
    expect(stats.find((s) => s.midi === 70)).toEqual({
      midi: 70,
      alpha: 1,
      beta: 1,
      n: 0,
      sum_abs_cents: 0,
      bias_cents: 0,
      last_seen: null,
    });
  });

  describe("a weekly decay that is due is applied first, inside the save", () => {
    const WEEK = 7 * 24 * 60 * 60 * 1000;
    const t0 = "2027-01-01T00:00:00.000Z";
    const weeksAfter = (w: number) => new Date(Date.parse(t0) + w * WEEK).toISOString();

    async function seed(stamp: string) {
      await repo.settings.set("voiceModelDecayedAt", stamp);
      await client.query(
        "INSERT INTO note_stats (midi, alpha, beta, sum_abs_cents, n, bias_cents, last_seen) VALUES (52, 10, 2, 40, 4, 5, '2026-12-01T00:00:00.000Z'), (70, 1, 1, 0, 0, 0, NULL)",
      );
    }
    const onlyNote52 = (sessionId: number) => ({
      attempts: [{ attempt: rangeAttempt(sessionId, 52), notes: [sustain(52, 0.9, 10)] }],
    });

    it("a stamp 3 weeks old: older rows decay once, the fresh event never", async () => {
      const sessionId = await repo.sessions.start("L0");
      await seed(t0);
      const nowIso = weeksAfter(3);
      await repo.range.saveCompleted({ ...input(sessionId, onlyNote52(sessionId)), nowIso });

      const f = 0.97 ** 3;
      const stats = await noteStats();
      expect(stats[0]!.alpha as number).toBeCloseTo(10 * f + 1, 10);
      expect(stats[0]!.beta as number).toBeCloseTo(2 * f, 10);
      expect(stats[0]!.last_seen).toBe(nowIso);
      expect(stats[1]!.alpha as number).toBeCloseTo(f, 10);
      expect(await repo.settings.get("voiceModelDecayedAt")).toBe(nowIso);
      expect((await rows("SELECT created_at FROM range_result"))[0]!.created_at).toBe(nowIso);

      // A load later the same week finds nothing due: the fresh hit is kept whole.
      const loaded = await repo.voiceModel.load(
        new Date(Date.parse(nowIso) + WEEK / 2).toISOString(),
      );
      expect(loaded.get(52)!.alpha).toBeCloseTo(10 * f + 1, 10);
      expect(loaded.get(70)!.alpha).toBeCloseTo(f, 10);
    });

    it("a future stamp is set back to now, with no decay", async () => {
      const sessionId = await repo.sessions.start("L0");
      await seed(weeksAfter(4));
      await repo.range.saveCompleted({ ...input(sessionId, onlyNote52(sessionId)), nowIso: t0 });
      const stats = await noteStats();
      expect(stats[0]).toMatchObject({ alpha: 11, beta: 2 });
      expect(stats[1]).toMatchObject({ alpha: 1, beta: 1 });
      expect(await repo.settings.get("voiceModelDecayedAt")).toBe(t0);
    });

    it("nowIso defaults to the real clock", async () => {
      const sessionId = await repo.sessions.start("L0");
      const before = Date.now();
      await repo.range.saveCompleted(input(sessionId));
      const created = Date.parse(
        (await rows("SELECT created_at FROM range_result"))[0]!.created_at as string,
      );
      expect(created).toBeGreaterThanOrEqual(before);
      expect(created).toBeLessThanOrEqual(Date.now());
    });
  });

  it("rejects an attempt from another session and writes nothing", async () => {
    const sessionId = await repo.sessions.start("L0");
    const other = await repo.sessions.start("L0");
    const good = input(sessionId);
    const mixed = {
      ...good,
      attempts: [...good.attempts, { attempt: rangeAttempt(other, 60), notes: [sustain(60, 0.9)] }],
    };
    await expect(repo.range.saveCompleted(mixed)).rejects.toThrow(/session/);
    expect(await rows("SELECT * FROM range_result")).toEqual([]);
    expect(await rows("SELECT * FROM attempt")).toEqual([]);
    expect(await rows("SELECT * FROM note_event")).toEqual([]);
    expect(await noteStats()).toEqual([]);
    expect(await repo.profile.get()).toBeNull();
  });

  it("creates the profile when none exists and updates speaking pitch when it does", async () => {
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted(input(sessionId, { speakingMidi: 51 }));
    expect(await repo.profile.get()).toMatchObject({ speakingMidi: 51, level: "L0" });

    await repo.profile.upsert({ level: "L1", birthYear: 1990 });
    await repo.range.saveCompleted(input(sessionId, { speakingMidi: 53 }));
    expect(await repo.profile.get()).toMatchObject({
      speakingMidi: 53,
      level: "L1",
      birthYear: 1990,
    });
  });

  it("nothing is written until completion: a failure part-way through rolls everything back", async () => {
    const sessionId = await repo.sessions.start("L0");
    await repo.profile.upsert({ speakingMidi: 50 });
    await client.query(
      "INSERT INTO note_stats (midi, alpha, beta, sum_abs_cents, n, bias_cents, last_seen) VALUES (52, 10, 2, 40, 4, 5, '2026-12-01T00:00:00.000Z')",
    );
    // A decay is due (3 weeks), so the save decays first; that must roll back too.
    const stamp = "2026-12-01T00:00:00.000Z";
    await repo.settings.set("voiceModelDecayedAt", stamp);
    const statsBefore = await noteStats();
    const good = { ...input(sessionId), nowIso: "2026-12-22T00:00:00.000Z" };
    const broken = {
      ...good,
      attempts: [
        ...good.attempts,
        // The last note event violates NOT NULL on note_event.score.
        { attempt: rangeAttempt(sessionId, 65), notes: [sustain(65, null as unknown as number)] },
      ],
    };

    await expect(repo.range.saveCompleted(broken)).rejects.toThrow(/NOT NULL/);

    expect(await rows("SELECT * FROM range_result")).toEqual([]);
    expect(await rows("SELECT * FROM attempt")).toEqual([]);
    expect(await rows("SELECT * FROM note_event")).toEqual([]);
    expect(await noteStats()).toEqual(statsBefore);
    expect((await repo.profile.get())?.speakingMidi).toBe(50);
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(stamp);

    // The connection is usable afterwards.
    await repo.range.saveCompleted(good);
    expect(await rows("SELECT * FROM range_result")).toHaveLength(1);
    // ...and the same save does decay when it succeeds.
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(good.nowIso);
  });
});

describe("range.latest", () => {
  it("is null when nothing is saved", async () => {
    expect(await repo.range.latest()).toBeNull();
  });

  it("ignores sessions without ended_at", async () => {
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted(input(sessionId));
    expect(await repo.range.latest()).toBeNull();

    await repo.sessions.end(sessionId);

    expect(await repo.range.latest()).toEqual({
      full: { low: 43, high: 66 },
      comfortable: { low: 48, high: 62 },
      comfortableSource: "sustains",
      voiceType: { kind: "likely", type: "baritone" },
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
  });

  it("returns the newest result of an ended session", async () => {
    const first = await repo.sessions.start("L0");
    await repo.range.saveCompleted(input(first));
    await repo.sessions.end(first);
    const second = await repo.sessions.start("L0");
    await repo.range.saveCompleted(
      input(second, {
        analysis: {
          full: { low: 45, high: 55 },
          comfortable: { low: 48, high: 52 },
          comfortableSource: "fallback",
        },
        voiceType: { kind: "between", types: ["bass", "baritone"] },
      }),
    );
    await repo.sessions.end(second);
    const unfinished = await repo.sessions.start("L0");
    await repo.range.saveCompleted(input(unfinished, { voiceType: { kind: "none" } }));

    expect(await repo.range.latest()).toMatchObject({
      full: { low: 45, high: 55 },
      comfortable: { low: 48, high: 52 },
      comfortableSource: "fallback",
      voiceType: { kind: "between", types: ["bass", "baritone"] },
    });
  });

  it("returns null ranges and no voice type when the test found none", async () => {
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted(
      input(sessionId, {
        analysis: { full: null, comfortable: null, comfortableSource: null },
        voiceType: { kind: "none" },
        attempts: [],
      }),
    );
    await repo.sessions.end(sessionId);
    expect(await repo.range.latest()).toMatchObject({
      full: null,
      comfortable: null,
      comfortableSource: null,
      voiceType: { kind: "none" },
    });
  });

  it("drops the distances and reads a damaged voice-type JSON as none", async () => {
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted(
      input(sessionId, {
        voiceType: {
          kind: "likely",
          type: "tenor",
          distances: { bass: 8, baritone: 3, tenor: 0 },
        } as VoiceTypeGuess,
      }),
    );
    await repo.sessions.end(sessionId);
    expect((await repo.range.latest())?.voiceType).toEqual({ kind: "likely", type: "tenor" });

    await client.query("UPDATE range_result SET voice_type_json = 'not json{'");
    expect((await repo.range.latest())?.voiceType).toEqual({ kind: "none" });
  });
});

describe("voiceModel.load", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const start = "2027-01-01T00:00:00.000Z";
  const at = (days: number) => new Date(Date.parse(start) + days * DAY).toISOString();

  async function seedStats() {
    await repo.settings.set("voiceModelDecayedAt", start);
    await client.query(
      "INSERT INTO note_stats (midi, alpha, beta, sum_abs_cents, n, bias_cents, last_seen) VALUES (50, 10, 4, 30, 3, -2, '2026-12-30T00:00:00.000Z'), (51, 3, 1, 0, 0, 0, NULL)",
    );
  }

  it("the migration stores voiceModelDecayedAt as an ISO timestamp", async () => {
    const value = await repo.settings.get("voiceModelDecayedAt");
    expect(typeof value).toBe("string");
    expect(new Date(value!).toISOString()).toBe(value);
  });

  it("returns the stored stats without decay within the first week", async () => {
    await seedStats();
    const stats = await repo.voiceModel.load(at(6.9));
    expect(stats.get(50)).toEqual({
      midi: 50,
      alpha: 10,
      beta: 4,
      n: 3,
      sumAbsCents: 30,
      biasCents: -2,
      lastSeen: "2026-12-30T00:00:00.000Z",
    });
    expect(stats.get(51)).toMatchObject({ alpha: 3, beta: 1, lastSeen: null });
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(start);
  });

  it("applies decay once per elapsed week, persists it and keeps the remainder", async () => {
    await seedStats();
    const stats = await repo.voiceModel.load(at(17)); // 2 whole weeks + 3 days
    expect(stats.get(50)!.alpha).toBeCloseTo(9.409, 10);
    expect(stats.get(50)!.beta).toBeCloseTo(3.7636, 10);
    expect(stats.get(50)).toMatchObject({ n: 3, sumAbsCents: 30, biasCents: -2 });
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(at(14));
    const stored = await noteStats();
    expect(stored[0]!.alpha as number).toBeCloseTo(9.409, 10);
    expect(stored[1]!.beta as number).toBeCloseTo(0.9409, 10);

    // Idempotent within the same week: 4 more days is still under a week since day 14.
    const again = await repo.voiceModel.load(at(20.5));
    expect(again.get(50)!.alpha).toBeCloseTo(9.409, 10);
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(at(14));

    // The carried-over remainder counts: day 21 is a week after day 14.
    const third = await repo.voiceModel.load(at(21));
    expect(third.get(50)!.alpha).toBeCloseTo(10 * 0.97 ** 3, 10);
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(at(21));
  });

  it("a missing or unparsable timestamp is set to now with no decay", async () => {
    await seedStats();
    await repo.settings.set("voiceModelDecayedAt", undefined);
    expect((await repo.voiceModel.load(at(100))).get(50)!.alpha).toBe(10);
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(at(100));

    await client.query(
      "UPDATE settings SET value = '\"someday\"' WHERE key = 'voiceModelDecayedAt'",
    );
    expect((await repo.voiceModel.load(at(200))).get(50)!.alpha).toBe(10);
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(at(200));
  });

  it("a clock that went backwards decays nothing and sets a future stamp back to now", async () => {
    await seedStats();
    expect((await repo.voiceModel.load(at(-30))).get(50)!.alpha).toBe(10);
    expect(await repo.settings.get("voiceModelDecayedAt")).toBe(at(-30));
  });

  it("is empty before any note was sung", async () => {
    expect((await repo.voiceModel.load(at(0))).size).toBe(0);
  });
});
