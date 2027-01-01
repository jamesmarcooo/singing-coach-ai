/**
 * Range test on synthetic singers (Week 3 exit criterion: "range test on fixtures yields expected
 * ranges"). Each siren and each sustain attempt is its own run through a fresh PitchAnalyzer and
 * PitchEngine (default options), in 128-sample blocks, then `analyseRange` and `guessVoiceType`.
 *
 * The stepping is simulated inline (controller ruling R1; Task 4 swaps in the real protocol):
 * up from speakingMidi one semitone at a time until two failed attempts at the same note or +18,
 * then down from speakingMidi − 1 until two failed attempts or −15. A failure is retried once.
 * Each sustain window is 3.5 s; the singer starts 0.3 s into it (reaction time).
 *
 * Gates (fixed): full and comfortable within ±1 semitone at each end, and the expected `likely`
 * voice type. The printed table is the evidence for ADR-0003.
 */
import { afterAll, describe, expect, test } from "vitest";
import { PitchAnalyzer } from "../../src/audio/pitch-core";
import { createPitchEngine, type EngineFrame } from "../../src/domain/pitch/engine";
import { analyseRange, type MidiRange, type RangeAnalysis } from "../../src/domain/range/analyse";
import {
  judgeSustain,
  type StableNote,
  stableNotes,
  type SustainResult,
} from "../../src/domain/range/stable";
import { guessVoiceType, type VoiceTypeId } from "../../src/domain/range/voice-type";
import { type SingerSpec, sirenAudio, sustainAudio } from "../support/singer";
import { addNoise, concat, silence } from "../support/signals";

const BLOCK = 128;
const LEAD_IN_SEC = 0.3;
const TAIL_SEC = 0.3;
const WINDOW_SEC = 3.5;
const REACTION_SEC = 0.3;
const MAX_UP = 18;
const MAX_DOWN = 15;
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
  voice: ReturnType<typeof guessVoiceType>;
};

function runTest(singer: Singer, sampleRate: number, snrDb: number | null): Outcome {
  let seed = 1;
  const noisy = (x: Float32Array) => (snrDb === null ? x : addNoise(x, snrDb, "pink", seed++));
  const stable: StableNote[] = [];
  const sustains: SustainResult[] = [];

  [true, true, false, false].forEach((up, i) => {
    const audio = concat(
      silence(LEAD_IN_SEC, sampleRate),
      sirenAudio(singer.spec, up, sampleRate),
      silence(TAIL_SEC, sampleRate),
    );
    stable.push(...stableNotes(runFrames(noisy(audio), sampleRate), `siren-${i}`));
  });

  let attempt = 0;
  const sing = (target: number): boolean => {
    const runId = `sustain-${attempt++}-${target}`;
    const voice = sustainAudio(singer.spec, target, sampleRate);
    const pad = Math.max(0, WINDOW_SEC - REACTION_SEC - voice.length / sampleRate);
    const audio = concat(silence(REACTION_SEC, sampleRate), voice, silence(pad, sampleRate));
    const frames = runFrames(noisy(audio), sampleRate);
    stable.push(...stableNotes(frames, runId));
    const r = judgeSustain(frames, runId, target, 0, { windowSec: WINDOW_SEC });
    sustains.push({ ...r, strained: false });
    return r.success;
  };
  const step = (start: number, dir: 1 | -1, limit: number) => {
    for (let k = 0; k <= limit; k++) {
      const target = start + dir * k;
      if (!sing(target) && !sing(target)) return;
    }
  };
  step(singer.speakingMidi, 1, MAX_UP);
  step(singer.speakingMidi - 1, -1, MAX_DOWN - 1);

  const analysis = analyseRange(stable, sustains);
  return { analysis, stable, sustains, voice: guessVoiceType(analysis.comfortable) };
}

const fmt = (r: MidiRange | null) => (r === null ? "none" : `${r.low}–${r.high}`);
const rows: string[] = [];

afterAll(() => {
  console.log(
    [
      "| singer | rate | SNR | full exp / got | comfortable exp / got | source | voice type (bass/baritone/tenor) |",
      "|---|---|---|---|---|---|---|",
      ...rows,
    ].join("\n"),
  );
});

function expectNear(got: MidiRange | null, want: MidiRange) {
  expect(got).not.toBeNull();
  expect(Math.abs(got!.low - want.low)).toBeLessThanOrEqual(TOLERANCE_SEMITONES);
  expect(Math.abs(got!.high - want.high)).toBeLessThanOrEqual(TOLERANCE_SEMITONES);
}

describe.each(SINGERS)("range test, $name singer", (singer) => {
  test.each(CONDITIONS)(
    "$sampleRate Hz, SNR $snrDb",
    ({ sampleRate, snrDb }) => {
      const { analysis, voice } = runTest(singer, sampleRate, snrDb);
      const d = voice.distances;
      const type =
        voice.kind === "likely"
          ? `likely ${voice.type}`
          : voice.kind === "between"
            ? `between ${voice.types.join(" and ")}`
            : "none";
      rows.push(
        `| ${singer.name} | ${sampleRate} | ${snrDb === null ? "clean" : `${snrDb} dB`} | ${fmt(singer.spec.full)} / ${fmt(analysis.full)} | ${fmt(singer.spec.comfortable)} / ${fmt(analysis.comfortable)} | ${analysis.comfortableSource} | ${type} (${d ? `${d.bass}/${d.baritone}/${d.tenor}` : "-"}) |`,
      );
      expectNear(analysis.full, singer.spec.full);
      expectNear(analysis.comfortable, singer.spec.comfortable);
      expect(analysis.comfortableSource).toBe("sustains");
      expect(voice).toMatchObject({ kind: "likely", type: singer.expected });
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
