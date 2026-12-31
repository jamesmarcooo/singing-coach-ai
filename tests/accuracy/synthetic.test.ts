/**
 * Synthetic accuracy run (spec §11.2): the real live pitch path (PitchAnalyzer → PitchEngine,
 * default options) on synthesised notes, scored against the §11.2 acceptance gates.
 * The printed table is the evidence for ADR-0002.
 *
 * Each condition (timbre × noise × sample rate) is one continuous stream: MIDI 40→76 ascending,
 * each note 1 s of signal followed by 0.3 s of the same noise alone (silence when clean),
 * fed in 128-sample blocks through a fresh analyser and engine. Noise is added to each note on
 * its own, so the SNR is relative to that note's RMS; the tail is noise at the same absolute
 * level. Frames in the first 50 ms after each onset are not scored for pitch.
 */
import { beforeAll, describe, expect, test } from "vitest";
import { analysisSizes, PitchAnalyzer, type PitchFrame } from "../../src/audio/pitch-core";
import { createPitchEngine } from "../../src/domain/pitch/engine";
import { midiToHz } from "../../src/domain/pitch/notes";
import {
  type Est,
  octaveErrorRate,
  rawPitchAccuracy,
  type Truth,
  voicingFalseAlarm,
} from "../support/metrics";
import {
  constant,
  type F0Curve,
  type NoiseColor,
  noiseOnly,
  rms,
  silence,
  synth,
  type SynthKind,
  vibrato,
} from "../support/signals";

const BLOCK = 128;
const FIRST_MIDI = 40;
const LAST_MIDI = 76;
const NOTE_SECONDS = 1;
const TAIL_SECONDS = 0.3;
const ONSET_SKIP_SECONDS = 0.05;
const VIBRATO_RATE_HZ = 5.5;

type Timbre = { name: string; kind: SynthKind; vibratoCents: number };
type Noise = { name: string; snrDb: number | null; color: NoiseColor | null };
type Group = "clean" | "10 dB";

const TIMBRES: Timbre[] = [
  { name: "saw", kind: "saw", vibratoCents: 0 },
  { name: "vowel-a", kind: "vowel-a", vibratoCents: 0 },
  { name: "vowel-i", kind: "vowel-i", vibratoCents: 0 },
  { name: "vowel-u", kind: "vowel-u", vibratoCents: 0 },
  { name: "vowel-a vib±30", kind: "vowel-a", vibratoCents: 30 },
  { name: "vowel-a vib±60", kind: "vowel-a", vibratoCents: 60 },
];

const CLEAN: Noise = { name: "clean", snrDb: null, color: null };
const noiseAt = (snrDb: number, color: NoiseColor): Noise => ({
  name: `${snrDb} dB ${color}`,
  snrDb,
  color,
});
const NOISES: Noise[] = [
  CLEAN,
  noiseAt(30, "white"),
  noiseAt(30, "pink"),
  noiseAt(20, "white"),
  noiseAt(20, "pink"),
  noiseAt(10, "white"),
  noiseAt(10, "pink"),
];
const NOISES_44K = [CLEAN, noiseAt(10, "white"), noiseAt(10, "pink")];
/**
 * ADR-0002 D9: at high native rates every size scales by k. These cells cover the low notes
 * that the unscaled sizes lost (saw, clean, MIDI 40–47). They are gated on their own and kept
 * out of the 44.1/48 kHz pools, so the pooled evidence in ADR-0002 is unchanged.
 */
const HIGH_RATES = [88200, 96000];
const HIGH_RATE_LAST_MIDI = 47;

/** §11.2 / Global Constraints acceptance thresholds. 30 and 20 dB use the clean ones. */
const GATES: Record<Group, { rpa: number; fa: number; octave: number }> = {
  clean: { rpa: 0.9, fa: 0.1, octave: 0.02 },
  "10 dB": { rpa: 0.8, fa: 0.15, octave: 0.04 },
};

type Cell = {
  sampleRate: number;
  timbre: string;
  noise: string;
  group: Group;
  rpa: number;
  octave: number;
  fa: number;
  /** Truth-voiced frames scored for pitch (onset skip excluded). */
  voicedFrames: number;
  /** Truth-unvoiced frames (tails). */
  unvoicedFrames: number;
  /** Engine frames received, and the number pitch-core must emit for the stream's length. */
  frames: number;
  expectedFrames: number;
};

function f0For(timbre: Timbre, midi: number): F0Curve {
  const hz = midiToHz(midi);
  return timbre.vibratoCents === 0
    ? constant(hz)
    : vibrato(hz, timbre.vibratoCents, VIBRATO_RATE_HZ);
}

/** Deterministic, distinct seed per note/tail and condition. */
function seedFor(
  sampleRate: number,
  timbreIndex: number,
  noise: Noise,
  midi: number,
  tail: boolean,
) {
  const colorIndex = noise.color === "pink" ? 1 : 0;
  return (
    (sampleRate === 44100 ? 1 : 0) * 10_000_000 +
    timbreIndex * 1_000_000 +
    (noise.snrDb ?? 0) * 10_000 +
    colorIndex * 1000 +
    midi * 2 +
    (tail ? 1 : 0)
  );
}

/** A new array: `x` plus `noise`, sample by sample. */
function withNoise(x: Float32Array, noise: Float32Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let n = 0; n < x.length; n++) out[n] = x[n]! + noise[n]!;
  return out;
}

/**
 * pitch-core emits its first frame once a full normal window has arrived (the hop counter has
 * passed the hop by then), and one more every hop after that, in either mode. Both sizes scale
 * with the sample rate (ADR-0002 D9).
 */
function expectedFrameCount(samples: number, sampleRate: number): number {
  const { normalWindow, hop } = analysisSizes(sampleRate);
  return samples < normalWindow ? 0 : Math.floor((samples - normalWindow) / hop) + 1;
}

function runCell(
  sampleRate: number,
  timbreIndex: number,
  notes: Float32Array[],
  noise: Noise,
): Cell {
  const timbre = TIMBRES[timbreIndex]!;
  const noteLen = notes[0]!.length;
  const tailLen = Math.round(TAIL_SECONDS * sampleRate);
  const periodLen = noteLen + tailLen;

  const analyzer = new PitchAnalyzer({ sampleRate });
  const engine = createPitchEngine();
  const est: Est[] = [];
  const onFrame = (f: Readonly<PitchFrame>) => {
    const out = engine.push(f);
    est.push({ t: out.t, midi: out.midi });
  };

  let offset = 0;
  const feed = (x: Float32Array) => {
    for (let i = 0; i < x.length; i += BLOCK) {
      analyzer.process(
        x.subarray(i, Math.min(i + BLOCK, x.length)),
        (offset + i) / sampleRate,
        onFrame,
      );
    }
    offset += x.length;
  };

  notes.forEach((note, i) => {
    const midi = FIRST_MIDI + i;
    if (noise.snrDb === null || noise.color === null) {
      feed(note);
      feed(silence(TAIL_SECONDS, sampleRate));
      return;
    }
    const levelDb = 20 * Math.log10(rms(note)) - noise.snrDb;
    const noteNoise = noiseOnly(
      NOTE_SECONDS,
      sampleRate,
      levelDb,
      noise.color,
      seedFor(sampleRate, timbreIndex, noise, midi, false),
    );
    feed(withNoise(note, noteNoise));
    feed(
      noiseOnly(
        TAIL_SECONDS,
        sampleRate,
        levelDb,
        noise.color,
        seedFor(sampleRate, timbreIndex, noise, midi, true),
      ),
    );
  });

  const truth: Truth = (t) => {
    const sample = t * sampleRate;
    const index = Math.floor(sample / periodLen);
    if (index < 0 || index >= notes.length) return null;
    const local = sample - index * periodLen;
    if (local >= noteLen) return null;
    const f0 = f0For(timbre, FIRST_MIDI + index)(local / sampleRate);
    return 69 + 12 * Math.log2(f0 / 440);
  };
  const skip = (t: number) => {
    const sample = t * sampleRate;
    const local = sample - Math.floor(sample / periodLen) * periodLen;
    return local < ONSET_SKIP_SECONDS * sampleRate;
  };

  let voicedFrames = 0;
  let unvoicedFrames = 0;
  for (const { t } of est) {
    if (truth(t) === null) unvoicedFrames++;
    else if (!skip(t)) voicedFrames++;
  }

  return {
    sampleRate,
    timbre: timbre.name,
    noise: noise.name,
    group: noise.snrDb === 10 ? "10 dB" : "clean",
    rpa: rawPitchAccuracy(est, truth, skip),
    octave: octaveErrorRate(est, truth, skip),
    fa: voicingFalseAlarm(est, truth),
    voicedFrames,
    unvoicedFrames,
    frames: est.length,
    expectedFrames: expectedFrameCount(offset, sampleRate),
  };
}

function runMatrix(): Cell[] {
  const plan: { sampleRate: number; timbres: number[]; noises: Noise[]; lastMidi: number }[] = [
    { sampleRate: 48000, timbres: TIMBRES.map((_, i) => i), noises: NOISES, lastMidi: LAST_MIDI },
    { sampleRate: 44100, timbres: [0], noises: NOISES_44K, lastMidi: LAST_MIDI },
    ...HIGH_RATES.map((sampleRate) => ({
      sampleRate,
      timbres: [0],
      noises: [CLEAN],
      lastMidi: HIGH_RATE_LAST_MIDI,
    })),
  ];
  const cells: Cell[] = [];
  for (const { sampleRate, timbres, noises, lastMidi } of plan) {
    for (const timbreIndex of timbres) {
      const timbre = TIMBRES[timbreIndex]!;
      // Synthesise each note once and reuse it across noise conditions.
      const notes: Float32Array[] = [];
      for (let midi = FIRST_MIDI; midi <= lastMidi; midi++) {
        notes.push(synth(timbre.kind, f0For(timbre, midi), NOTE_SECONDS, sampleRate));
      }
      for (const noise of noises) cells.push(runCell(sampleRate, timbreIndex, notes, noise));
    }
  }
  return cells;
}

/** Frame-weighted pooling of per-cell rates over a group. */
function pooled(cells: Cell[]) {
  let voiced = 0;
  let unvoiced = 0;
  let rpa = 0;
  let octave = 0;
  let fa = 0;
  for (const c of cells) {
    voiced += c.voicedFrames;
    unvoiced += c.unvoicedFrames;
    rpa += c.rpa * c.voicedFrames;
    octave += c.octave * c.voicedFrames;
    fa += c.fa * c.unvoicedFrames;
  }
  return { rpa: rpa / voiced, octave: octave / voiced, fa: fa / unvoiced, voiced, unvoiced };
}

const round = (x: number) => Math.round(x * 10_000) / 10_000;

describe("synthetic pitch accuracy (spec §11.2)", () => {
  let cells: Cell[] = [];

  beforeAll(() => {
    const started = performance.now();
    cells = runMatrix();
    const seconds = ((performance.now() - started) / 1000).toFixed(1);

    console.log(`Synthetic accuracy matrix: ${cells.length} streams in ${seconds} s`);
    console.table(
      cells.map((c) => ({
        sr: c.sampleRate,
        timbre: c.timbre,
        noise: c.noise,
        RPA: round(c.rpa),
        octave: round(c.octave),
        FA: round(c.fa),
        voiced: c.voicedFrames,
        unvoiced: c.unvoicedFrames,
      })),
    );
    const base = cells.filter((c) => !HIGH_RATES.includes(c.sampleRate));
    console.table(
      (Object.keys(GATES) as Group[])
        .flatMap((group) => [
          { group, sr: "44.1+48k", p: pooled(base.filter((c) => c.group === group)) },
          {
            group,
            sr: "44100",
            p: pooled(base.filter((c) => c.group === group && c.sampleRate === 44100)),
          },
        ])
        .map(({ group, sr, p }) => {
          return {
            group,
            sr,
            RPA: round(p.rpa),
            octave: round(p.octave),
            FA: round(p.fa),
            voiced: p.voiced,
            unvoiced: p.unvoiced,
          };
        }),
    );
  }, 120_000);

  test("runs the whole matrix: 48 kHz in full, saw clean and 10 dB at 44.1 kHz, saw clean MIDI 40–47 at 88.2 and 96 kHz", () => {
    expect(cells.filter((c) => c.sampleRate === 48000)).toHaveLength(
      TIMBRES.length * NOISES.length,
    );
    expect(cells.filter((c) => c.sampleRate === 44100)).toHaveLength(NOISES_44K.length);
    for (const sr of HIGH_RATES) expect(cells.filter((c) => c.sampleRate === sr)).toHaveLength(1);
    for (const c of cells) {
      expect(c.voicedFrames).toBeGreaterThan(0);
      expect(c.unvoicedFrames).toBeGreaterThan(0);
    }
  });

  test("every stream yields exactly one engine frame per hop (no dropped frames)", () => {
    for (const c of cells) {
      expect(c.frames, `${c.sampleRate} ${c.timbre} ${c.noise}`).toBe(c.expectedFrames);
    }
  });

  // ADR-0002 D6: stricter than the pooled gate.
  test(`every clean-group cell reaches RPA ≥ ${GATES.clean.rpa} on its own`, () => {
    for (const c of cells.filter((c) => c.group === "clean")) {
      expect(c.rpa, `${c.sampleRate} ${c.timbre} ${c.noise}`).toBeGreaterThanOrEqual(
        GATES.clean.rpa,
      );
    }
  });

  // ADR-0002 D9: low notes at high native rates, with scaled sizes.
  test("88.2 and 96 kHz cells (MIDI 40–47): RPA ≥ 0.9 and no octave errors", () => {
    const high = cells.filter((c) => HIGH_RATES.includes(c.sampleRate));
    expect(high).toHaveLength(HIGH_RATES.length);
    for (const c of high) {
      expect(c.rpa, `${c.sampleRate}`).toBeGreaterThanOrEqual(GATES.clean.rpa);
      expect(c.octave, `${c.sampleRate}`).toBe(0);
    }
  });

  // ADR-0002 D6 (T6-2): the 44.1 kHz cells are also gated on their own, so a 44.1 kHz failure
  // can't hide inside the 48 kHz pool.
  describe.each(
    (Object.keys(GATES) as Group[]).flatMap((group) => [
      { group, label: "44.1 and 48 kHz", only44k: false },
      { group, label: "44.1 kHz only", only44k: true },
    ]),
  )("$group group (pooled, $label)", ({ group, only44k }) => {
    const gate = GATES[group];
    const p = () =>
      pooled(
        cells.filter(
          (c) =>
            c.group === group &&
            !HIGH_RATES.includes(c.sampleRate) &&
            (!only44k || c.sampleRate === 44100),
        ),
      );

    test(`raw pitch accuracy ≥ ${gate.rpa}`, () => {
      expect(p().rpa).toBeGreaterThanOrEqual(gate.rpa);
    });

    test(`voicing false-alarm rate ≤ ${gate.fa}`, () => {
      expect(p().fa).toBeLessThanOrEqual(gate.fa);
    });

    test(`octave-error rate ≤ ${gate.octave * 100}%`, () => {
      expect(p().octave).toBeLessThanOrEqual(gate.octave);
    });
  });
});
