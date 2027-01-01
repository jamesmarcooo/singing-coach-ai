/**
 * Range test on synthetic singers (Week 3 exit criterion: "range test on fixtures yields expected
 * ranges"). Each siren and each sustain attempt is its own run through a fresh PitchAnalyzer and
 * PitchEngine (default options), in 128-sample blocks, then `analyseRange` and `voiceTypeFor`.
 *
 * The stepping is the real `createRangeProtocol`; `strained` comes from `strainFlag` with
 * `strainContextFor` (the median rms of the sustains before this one). Each sustain window is 3.5 s; the singer starts
 * 0.3 s into it (reaction time).
 *
 * Gates (fixed): full and comfortable within ±1 semitone at each end, and the expected `likely`
 * voice type. The 10 dB cells gate full differently (ADR-0003 D9; see CONDITIONS_10DB). The
 * printed table is the evidence for ADR-0003.
 */
import { afterAll, describe, expect, test } from "vitest";
import { PitchAnalyzer } from "../../src/audio/pitch-core";
import { createPitchEngine, type EngineFrame } from "../../src/domain/pitch/engine";
import { analyseRange, type MidiRange, type RangeAnalysis } from "../../src/domain/range/analyse";
import { createRangeProtocol, type ProtocolStep } from "../../src/domain/range/protocol";
import {
  judgeSustain,
  type StableNote,
  stableNotes,
  type SustainResult,
} from "../../src/domain/range/stable";
import { medianRmsDb, strainContextFor, strainFlag } from "../../src/domain/range/strain";
import { type VoiceTypeId, voiceTypeFor } from "../../src/domain/range/voice-type";
import { type SingerSpec, sirenAudio, sustainAudio } from "../support/singer";
import { addNoise, concat, silence } from "../support/signals";

const BLOCK = 128;
const LEAD_IN_SEC = 0.3;
const TAIL_SEC = 0.3;
const WINDOW_SEC = 3.5;
const REACTION_SEC = 0.3;
const TOLERANCE_SEMITONES = 1;
/** About 3 s per cell on a dev machine; the default 5 s is too tight for slower runners. */
const CELL_TIMEOUT_MS = 30_000;

type Singer = { name: string; spec: SingerSpec; speakingMidi: number; expected: VoiceTypeId };

const SINGERS: Singer[] = [
  {
    name: "baritone-ish",
    spec: { comfortable: { low: 48, high: 62 }, full: { low: 43, high: 66 } },
    speakingMidi: 50,
    expected: "baritone",
  },
  {
    name: "tenor-ish",
    spec: { comfortable: { low: 52, high: 67 }, full: { low: 48, high: 70 } },
    speakingMidi: 55,
    expected: "tenor",
  },
];

const CONDITIONS = [48000, 44100].flatMap((sampleRate) =>
  [null, 20].map((snrDb) => ({ sampleRate, snrDb })),
);

/**
 * 10 dB cells (ADR-0003 D9): the siren's short holds at the low extreme are mostly unvoiced in
 * pink noise, so full falls short of the truth there. They have their own gates: comfortable,
 * source, voice type and strain as above; full never wider than the truth (±1); plus a regression
 * guard on the shortfall.
 */
const CONDITIONS_10DB = [48000, 44100].map((sampleRate) => ({ sampleRate, snrDb: 10 }));

function runFrames(audio: Float32Array, sampleRate: number): EngineFrame[] {
  const analyzer = new PitchAnalyzer({ sampleRate });
  const engine = createPitchEngine();
  const out: EngineFrame[] = [];
  for (let i = 0; i < audio.length; i += BLOCK) {
    analyzer.process(audio.subarray(i, i + BLOCK), i / sampleRate, (f) => out.push(engine.push(f)));
  }
  return out;
}

type Outcome = {
  analysis: RangeAnalysis;
  stable: StableNote[];
  sustains: SustainResult[];
  endedBy: string[];
  voice: ReturnType<typeof voiceTypeFor>;
};

function runTest(singer: Singer, sampleRate: number, snrDb: number | null): Outcome {
  let seed = 1;
  const noisy = (x: Float32Array) => (snrDb === null ? x : addNoise(x, snrDb, "pink", seed++));
  const stable: StableNote[] = [];

  [true, true, false, false].forEach((up, i) => {
    const audio = concat(
      silence(LEAD_IN_SEC, sampleRate),
      sirenAudio(singer.spec, up, sampleRate),
      silence(TAIL_SEC, sampleRate),
    );
    stable.push(...stableNotes(runFrames(noisy(audio), sampleRate), `siren-${i}`));
  });

  let attempt = 0;
  const sing = (target: number) => {
    const runId = `sustain-${attempt++}-${target}`;
    const voice = sustainAudio(singer.spec, target, sampleRate);
    const pad = Math.max(0, WINDOW_SEC - REACTION_SEC - voice.length / sampleRate);
    const audio = concat(silence(REACTION_SEC, sampleRate), voice, silence(pad, sampleRate));
    const frames = runFrames(noisy(audio), sampleRate);
    stable.push(...stableNotes(frames, runId));
    return judgeSustain(frames, runId, target, 0, { windowSec: WINDOW_SEC });
  };
  const protocol = createRangeProtocol({ speakingMidi: singer.speakingMidi });
  for (let step = protocol.current(); step.phase !== "done"; step = protocol.current()) {
    const r = sing(step.targetMidi);
    const strained = strainFlag(r, strainContextFor(step, r, protocol.results));
    protocol.record({ ...r, strained });
  }
  const sustains = [...protocol.results];
  const { endedBy } = protocol.current() as Extract<ProtocolStep, { phase: "done" }>;

  const analysis = analyseRange(stable, sustains);
  return { analysis, stable, sustains, endedBy, voice: voiceTypeFor(analysis) };
}

const fmt = (r: MidiRange | null) => (r === null ? "none" : `${r.low}–${r.high}`);
const rows: string[] = [];

afterAll(() => {
  console.log(
    [
      "| singer | rate | SNR | full exp / got | comfortable exp / got | source | voice type (bass/baritone/tenor) | sustains / strained | max window σ / dB over median | ended by |",
      "|---|---|---|---|---|---|---|---|---|---|",
      ...rows,
    ].join("\n"),
  );
});

/** The largest window σ, and the largest rise over the running median, across the sustains. */
function strainPeaks(sustains: readonly SustainResult[]): string {
  const sd = Math.max(0, ...sustains.map((r) => r.windowSdCents ?? 0));
  const rise = sustains.map((r, i) => {
    const median = medianRmsDb(sustains.slice(0, i));
    return median === null || r.meanRmsDb === null ? 0 : r.meanRmsDb - median;
  });
  return `${sd.toFixed(1)} / ${Math.max(0, ...rise).toFixed(1)}`;
}

function expectNear(got: MidiRange | null, want: MidiRange) {
  expect(got).not.toBeNull();
  expect(Math.abs(got!.low - want.low)).toBeLessThanOrEqual(TOLERANCE_SEMITONES);
  expect(Math.abs(got!.high - want.high)).toBeLessThanOrEqual(TOLERANCE_SEMITONES);
}

/** Runs one cell and adds its row to the printed table. */
function runCell(singer: Singer, sampleRate: number, snrDb: number | null): Outcome {
  const outcome = runTest(singer, sampleRate, snrDb);
  const { analysis, voice, sustains, endedBy } = outcome;
  const d = voice.distances;
  const type =
    voice.kind === "likely"
      ? `likely ${voice.type}`
      : voice.kind === "between"
        ? `between ${voice.types.join(" and ")}`
        : "none";
  rows.push(
    `| ${singer.name} | ${sampleRate} | ${snrDb === null ? "clean" : `${snrDb} dB`} | ${fmt(singer.spec.full)} / ${fmt(analysis.full)} | ${fmt(singer.spec.comfortable)} / ${fmt(analysis.comfortable)} | ${analysis.comfortableSource} | ${type} (${d ? `${d.bass}/${d.baritone}/${d.tenor}` : "-"}) | ${sustains.length} / ${sustains.filter((r) => r.strained).length} | ${strainPeaks(sustains)} | ${endedBy.join(", ")} |`,
  );
  return outcome;
}

describe.each(SINGERS)("range test, $name singer", (singer) => {
  test.each(CONDITIONS)(
    "$sampleRate Hz, SNR $snrDb",
    ({ sampleRate, snrDb }) => {
      const { analysis, voice, sustains } = runCell(singer, sampleRate, snrDb);
      expect(sustains.filter((r) => r.strained)).toEqual([]);
      expectNear(analysis.full, singer.spec.full);
      expectNear(analysis.comfortable, singer.spec.comfortable);
      expect(analysis.comfortableSource).toBe("sustains");
      expect(voice).toMatchObject({ kind: "likely", type: singer.expected });
    },
    CELL_TIMEOUT_MS,
  );
});

describe.each(SINGERS)("range test at 10 dB SNR (ADR-0003 D9), $name singer", (singer) => {
  test.each(CONDITIONS_10DB)(
    "$sampleRate Hz, SNR $snrDb",
    ({ sampleRate, snrDb }) => {
      const { analysis, voice, sustains } = runCell(singer, sampleRate, snrDb);
      const truth = singer.spec.full;
      expect(sustains.filter((r) => r.strained)).toEqual([]);
      expectNear(analysis.comfortable, singer.spec.comfortable);
      expect(analysis.comfortableSource).toBe("sustains");
      expect(voice).toMatchObject({ kind: "likely", type: singer.expected });
      // Full is never wider than the truth.
      expect(analysis.full).not.toBeNull();
      expect(analysis.full!.low).toBeGreaterThanOrEqual(truth.low - TOLERANCE_SEMITONES);
      expect(analysis.full!.high).toBeLessThanOrEqual(truth.high + TOLERANCE_SEMITONES);
      // Regression guard, not an acceptance gate: today's measured shortfall at 10 dB (ADR-0003
      // D9 and Known limits). It only catches a further decline; it doesn't make the shortfall OK.
      expect(analysis.full!.low).toBeLessThanOrEqual(truth.low + 4);
      expect(analysis.full!.high).toBeGreaterThanOrEqual(truth.high - 2);
    },
    CELL_TIMEOUT_MS,
  );
});

describe("octave-low answer through the real pitch path", () => {
  test.each([48000, 44100])(
    "%i Hz: a miss at the target, a stable note an octave down",
    (sampleRate) => {
      const spec = SINGERS[0]!.spec;
      // 70 is above the full range (43–66); 58 is inside it, so the singer answers an octave low.
      const audio = concat(silence(REACTION_SEC, sampleRate), sustainAudio(spec, 70, sampleRate));
      const r = judgeSustain(runFrames(audio, sampleRate), "s", 70, 0);
      expect(r.success).toBe(false);
      expect(Math.round(r.stableMidi!)).toBe(58);
      expect(r.heldSec).toBeGreaterThan(1.5);
    },
  );
});
