# Week 1: Foundations and Spikes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deployed static site where you press Start, sing, and see your pitch drawn live against a target note, with the latency and accuracy measured in CI. Plus a decided browser-storage approach (ADR-0001).

**Architecture:**
- Live pitch path: mic → AudioWorklet running a shared, allocation-free `PitchAnalyzer` (pitchy/MPM) → frames posted to the main thread → pure `PitchEngine` (gates, octave guard, median-3) → canvas pitch line.
- Storage spike (independent): SQLite-wasm on the OPFS SAH pool inside a dedicated worker, reached through a typed message client and a minimal Kysely dialect, proven next to a YouTube iframe without COOP/COEP headers.
- Pure domain code is unit-tested in Node. Browser behaviour is tested with Playwright and fake microphone input.

**Tech Stack:** Node 22 LTS, Vite 8, React 19, TypeScript 6.0 (strict), Vitest 5, Playwright 1.66, ESLint 10 + typescript-eslint 8, Prettier 3, pitchy 4.1 (MIT), @sqlite.org/sqlite-wasm 3.55 (Apache-2.0), Kysely 0.29 (MIT), GitHub Actions + GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-30-singing-coach-ai-design.md`. This plan covers §13 week 1 and implements the first slice of M2 and M3, plus spikes for D5 and §10.

## Prerequisites (owner, once, before Task 11)

- GitHub Pages: repo **Settings → Pages → Source: GitHub Actions**. Pages on a **private** repo requires a paid GitHub plan; otherwise make the repo public (D3 allows either).
- Optional: **Settings → General → Automatically delete head branches**.

## Global Constraints

- Node `>=22.12` (Vite 8 engine floor). Use Node 22 in CI.
- TypeScript pinned to `~6.0.3`. typescript-eslint 8 supports `typescript <6.1.0`; don't install TS 7.
- Dependencies must be MIT, Apache-2.0, ISC, BSD or MPL-2.0. No GPL/AGPL, no unlicensed code (CLAUDE.md rule 4).
- `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } })` (spec M1/§10.1).
- `AudioContext({ latencyHint: "interactive" })` at the device's native sample rate. Never assume 48 kHz.
- Analysis: window **1024**, hop **256**.
  - Low mode uses window **2048**: enter when f0 < **110 Hz** for **3** frames, exit when f0 > **130 Hz** (§6.1).
- Gates: voiced only if `clarity ≥ 0.90`, `rms ≥ noiseFloorDb + 12`, and `60 ≤ hz ≤ 1100`. The default `noiseFloorDb` is **−70 dBFS** until measured (M1 comes in week 2).
- Smoothing: **3-frame median** on MIDI value. Octave-jump guard: a jump of **1200 ± 100 cents** that lasts **fewer than 4 frames** is rejected (§6.1).
- Octave folding (levels L0–L2): `centsFolded = ((cents + 600) mod 1200) − 600`, using a true (always non-negative) modulo.
- Feedback zones: **on** if |c| ≤ tol; **close** if tol < |c| ≤ 2·tol; **far** otherwise. Week-1 tolerance is **50 cents**, octave-folded.
  - Colours: on = green, close = amber with ↑/↓, far = soft blue. **Never red** (§3.4).
- No allocations inside `AudioWorkletProcessor.process()` (§10.5).
- Latency: p95 **voice-to-pixel ≤ 60 ms** (target, measured manually). **CI gate: p95 pipeline latency (onset → main-thread receipt) ≤ 30 ms** (§11.1).
- Accuracy gates (§11.2):

  | Condition | RPA | Voicing FA | Octave errors |
  |---|---|---|---|
  | Clean | ≥ 0.90 | ≤ 0.10 | ≤ 2% |
  | 10 dB SNR | ≥ 0.80 | ≤ 0.15 | ≤ 4% |

- **No COOP/COEP headers** on the dev server, preview server or Pages (§5.4). `crossOriginIsolated` must be `false` in tests.
- Pages base path: `/singing-coach-ai/` via `BASE_PATH`; local builds use `/`.
- Week-1 external hosts: only `www.youtube-nocookie.com` (DB spike page). No analytics, no CDNs.
- Learner-facing copy follows §3.4. Banned words: "tone deaf", "bad", "wrong", "terrible", "failure", "can't sing". All copy lives in `src/ui/i18n/en.ts`, and `voice-coach` approves it.
- No copyrighted audio or charts. Test audio is synthesised by our own code; generated WAVs are git-ignored.

## Review Focus

1. **Mic permission denied, or no mic plugged in.** The learner sees what to do and can press Start again; the app doesn't crash or hang. → Task 8, test `mic errors show guidance`.
2. **The device runs at 44.1 kHz** (common on Windows and Bluetooth). Notes are still detected correctly. → Task 4 test `detects A3 at 44.1 kHz`, and Task 6 runs a 44.1 kHz subset.
3. **Only room noise** (fan, aircon, TV), with no singing. No phantom notes are drawn. → Task 5 gate tests and Task 6 voicing false-alarm gate on noise-only audio.
4. **App open in two tabs.** The second tab clearly says the data is open elsewhere, and nothing is wiped. → Task 10 e2e `second tab reports locked storage` (with `preserveOnInitFailure: true`).
5. **Low male notes (E2–F♯2)** where a 1024 window is too short. Low mode engages, with no octave-up errors. → Task 4 test `switches to low mode below 110 Hz`, and Task 6 sweeps from MIDI 40.

## File map

| Path | Responsibility | Task |
|---|---|---|
| `package.json`, `tsconfig.json`, `tsconfig.worklet.json`, `tsconfig.worker.json`, `vite.config.ts`, `eslint.config.js`, `.prettierrc.json`, `playwright.config.ts`, `index.html`, `.github/workflows/ci.yml` | Tooling and CI | 1 |
| `src/main.tsx`, `src/ui/App.tsx` | App shell and hash routing (`#/` live pitch, `#/spike/db`) | 1, 8, 10 |
| `src/domain/pitch/notes.ts` | Hz ↔ MIDI, cents, folding, note names | 2 |
| `src/domain/pitch/feedback.ts` | Feedback zone from cents | 2 |
| `tests/support/signals.ts`, `tests/support/wav.ts`, `tools/gen-fixtures/generate.ts` | Synthetic audio, WAV writer, fixture generator | 3 |
| `src/audio/pitch-core.ts` | `PitchAnalyzer` (shared by the worklet and tests; no DOM) | 4 |
| `src/domain/pitch/engine.ts` | `PitchEngine`: gates, octave guard, median-3 | 5 |
| `tests/support/metrics.ts`, `tests/accuracy/synthetic.test.ts` | Accuracy metrics and gates | 6 |
| `src/audio/worklet/pitch-processor.ts`, `src/audio/engine.ts`, `src/audio/types.ts` | Worklet and `AudioEngine` | 7 |
| `src/ui/pitch-line/layout.ts`, `src/ui/pitch-line/PitchLine.tsx`, `src/ui/screens/LivePitch.tsx`, `src/ui/i18n/en.ts` | Live pitch screen | 8 |
| `src/audio/latency-probe.ts`, `tests/e2e/latency.spec.ts` | Latency measurement and CI gate | 9 |
| `src/db/protocol.ts`, `src/db/worker.ts`, `src/db/client.ts`, `src/db/kysely-dialect.ts`, `src/ui/screens/DbSpike.tsx` | Storage spike | 10 |
| `docs/adr/0001-browser-storage.md`, `docs/adr/0002-live-pitch-engine.md`, `CLAUDE.md`, `README.md` | Decisions and docs | 11 |

**Ordering:** 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 11. **Task 10 depends only on Task 1** and can run in a parallel session or worktree.

---

### Task 1: Project scaffold, tooling and CI

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.worklet.json`, `tsconfig.worker.json`, `vite.config.ts`, `eslint.config.js`, `.prettierrc.json`, `playwright.config.ts`, `index.html`, `src/main.tsx`, `src/ui/App.tsx`, `.github/workflows/ci.yml`
- Modify: `.gitignore` (add `tests/fixtures/generated/`)
- Test: `tests/unit/smoke.test.ts`, `tests/e2e/smoke.spec.ts`

**Interfaces:**
- Produces:
  - npm scripts `dev`, `build`, `preview`, `test`, `test:e2e`, `lint`, `typecheck`, `format`, `fixtures`;
  - `App` renders a heading "Singing Coach" and a `<main>` routed by `location.hash`;
  - Playwright projects with fake-mic support via `test.use({ launchOptions })`.

- [x] **Step 1: Initialise the project.**
  - Dependencies: `react@19 react-dom@19 pitchy@4.1 @sqlite.org/sqlite-wasm@3.55.0-build1 kysely@0.29`.
  - Dev dependencies: `vite@8 @vitejs/plugin-react@6 typescript@~6.0.3 vitest@5 @playwright/test@1.66 eslint@10 @eslint/js typescript-eslint@8 eslint-plugin-react-hooks@7 globals prettier@3 @types/react @types/react-dom @types/node @types/audioworklet tsx`.
  - Set `"type": "module"` and `"engines": { "node": ">=22.12" }`.
- [x] **Step 2: Configure TypeScript.**
  - Three configs:
    - `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `lib: ["ES2022","DOM","DOM.Iterable"]`, `types: ["vite/client"]`; excludes `src/audio/worklet/**` and `src/db/worker.ts`.
    - `tsconfig.worklet.json`: `lib: ["ES2022"]`, `types: ["audioworklet"]`; includes `src/audio/worklet/**` and `src/audio/pitch-core.ts`.
    - `tsconfig.worker.json`: `lib: ["ES2022","WebWorker"]`; includes `src/db/worker.ts` and `src/db/protocol.ts`.
  - `typecheck` = `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.worklet.json --noEmit && tsc -p tsconfig.worker.json --noEmit`.
- [x] **Step 3: Configure Vite.**
  - `base: process.env.BASE_PATH ?? "/"`, `plugins: [react()]`, `worker: { format: "es" }`, `optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] }`.
  - `test: { include: ["tests/unit/**/*.test.ts", "tests/accuracy/**/*.test.ts"], environment: "node" }`.
  - **Do not** set `server.headers` or `preview.headers`.
- [x] **Step 4: Configure ESLint and Prettier.**
  - ESLint flat config: `@eslint/js` recommended + `typescript-eslint` recommended + `react-hooks` recommended.
  - Prettier: `{ "printWidth": 100, "singleQuote": false }`.
- [x] **Step 5: Configure Playwright.**
  - `webServer: { command: "npm run build && npm run preview -- --port 4173 --strictPort", url: "http://localhost:4173" }`, `use.baseURL` to match.
  - One project, `chromium`, with `permissions: ["microphone"]` and `launchOptions.args: ["--autoplay-policy=no-user-gesture-required"]`, so an `AudioContext` created without a click still runs. Files that need a fake mic extend these args.
  - `globalSetup: "./tools/gen-fixtures/generate.ts"`. Create it now as `export default async function () {}`; Task 3 fills it in.
- [x] **Step 6: Write the smoke tests.**
  - `tests/unit/smoke.test.ts`: `expect(1 + 1).toBe(2)`.
  - `tests/e2e/smoke.spec.ts`:

    ```ts
    test("app shell loads without cross-origin isolation", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Singing Coach" })).toBeVisible();
      expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
    });
    ```

- [x] **Step 7: Run all checks.** `npm run lint && npm run typecheck && npm test && npx playwright install chromium && npm run test:e2e`. Expected: all pass, with 1 unit and 1 e2e test.
- [x] **Step 8: Write the CI workflow.** `.github/workflows/ci.yml` runs on pull requests and pushes to `main`, Node 22 with npm cache: `npm ci` → `lint` → `typecheck` → `test` → `npx playwright install --with-deps chromium` → `test:e2e`. Upload `playwright-report/` on failure.
- [x] **Step 9: Commit.** `git commit -m "Scaffold Vite + React + TS app with lint, tests and CI"`

---

### Task 2: Pitch math and feedback zones

**Files:**
- Create: `src/domain/pitch/notes.ts`, `src/domain/pitch/feedback.ts`
- Test: `tests/unit/pitch/notes.test.ts`, `tests/unit/pitch/feedback.test.ts`

**Interfaces:**
- Produces:

  ```ts
  export function hzToMidi(hz: number): number;                 // 69 + 12·log2(hz/440), fractional
  export function midiToHz(midi: number): number;
  export function centsBetween(hz: number, targetHz: number): number; // 1200·log2(hz/targetHz)
  export function foldCents(cents: number): number;             // range [-600, 600)
  export function noteName(midi: number): string;               // nearest note, sharps, e.g. "A3", "C#4"
  export type FeedbackZone = "on" | "close-high" | "close-low" | "far";
  export function feedbackZone(cents: number, tolCents: number, octaveFold: boolean): FeedbackZone;
  ```

- [x] **Step 1: Write the failing tests.** Use `toBeCloseTo(x, 6)` for floats.
  - `hzToMidi(440) → 69`, `hzToMidi(220) → 57`, `hzToMidi(82.4069) → 40`.
  - `midiToHz(60) → 261.6256 (±1e-4)`.
  - `centsBetween(440, 220) → 1200`, `centsBetween(224, 220) → 31.194 (±1e-3)`.
  - `foldCents(1250) → 50`, `foldCents(-700) → 500`, `foldCents(-1210) → -10`, `foldCents(600) → -600`.
  - `noteName(57) → "A3"`, `noteName(60) → "C4"`, `noteName(61) → "C#4"`, `noteName(57.4) → "A3"`, `noteName(57.6) → "A#3"`.
  - Feedback zones, with tol 50:

    | Call | Result |
    |---|---|
    | `feedbackZone(31, 50, true)` | `"on"` |
    | `feedbackZone(50, 50, true)` | `"on"` |
    | `feedbackZone(-69, 50, true)` | `"close-low"` |
    | `feedbackZone(100, 50, true)` | `"close-high"` |
    | `feedbackZone(131, 50, true)` | `"far"` |
    | `feedbackZone(1231, 50, true)` | `"on"` (folded) |
    | `feedbackZone(1231, 50, false)` | `"far"` |

- [x] **Step 2: Run the tests.** `npx vitest run tests/unit/pitch`. Expected: FAIL (modules missing).
- [x] **Step 3: Implement** the functions with the formulas in the Interfaces block.
- [x] **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Add pitch math and feedback zones"`

---

### Task 3: Synthetic signals and WAV fixtures

**Files:**
- Create: `tests/support/signals.ts`, `tests/support/wav.ts`, `tools/gen-fixtures/generate.ts`
- Modify: `playwright.config.ts` (`globalSetup` → `tools/gen-fixtures/generate.ts`), `package.json` (`"fixtures": "tsx tools/gen-fixtures/generate.ts"`)
- Test: `tests/unit/support/signals.test.ts`, `tests/unit/support/wav.test.ts`

**Interfaces:**
- Produces:

  ```ts
  export type F0Curve = (tSec: number) => number;               // Hz; 0 = unvoiced
  export function constant(hz: number): F0Curve;
  export function vibrato(hz: number, depthCents: number, rateHz: number): F0Curve;
  export function synth(kind: "sine" | "saw" | "vowel-a" | "vowel-i" | "vowel-u",
                        f0: F0Curve, seconds: number, sampleRate: number, amp?: number): Float32Array;
  export function silence(seconds: number, sampleRate: number): Float32Array;
  export function concat(...parts: Float32Array[]): Float32Array;
  export function addNoise(x: Float32Array, snrDb: number, color: "white" | "pink", seed: number): Float32Array;
  export function noiseOnly(seconds: number, sampleRate: number, levelDb: number, color: "white" | "pink", seed: number): Float32Array;
  export function rms(x: Float32Array): number;
  export function encodeWavPcm16(x: Float32Array, sampleRate: number): Uint8Array;
  ```

- **Fixture files** (written by `generate.ts` to `tests/fixtures/generated/`, mono, 48 kHz):
  - `tone-224hz.wav`: 3 s sine, amp 0.3.
  - `silence.wav`: 3 s of silence.

- [x] **Step 1: Write the failing tests.**
  - `rms(synth("sine", constant(220), 1, 48000, 0.5))` ≈ `0.5/√2` (±1e-3).
  - The measured SNR of `addNoise(sine, 10, "white", 1)` is 10 dB (±0.3).
  - The same `seed` gives identical output.
  - `synth("vowel-a", …)` has its largest FFT peak near F1 = 700 Hz for f0 = 110 Hz (the peak harmonic lies within 550–850 Hz).
  - `encodeWavPcm16` output starts with ASCII `"RIFF"`, has `"WAVE"` at byte 8, reads sample rate 48000 at bytes 24–27 (little-endian), and has length `44 + 2·n`.
- [x] **Step 2: Run the tests.** `npx vitest run tests/unit/support`. Expected: FAIL.
- [x] **Step 3: Implement.**
  - Synthesise by phase accumulation, `φ += 2π·f0(t)/sr`, so vibrato curves stay continuous.
  - `saw` and `vowel-*` sum harmonics `k·f0 < 5000 Hz`.
  - Vowel harmonic amplitude = `(1/k) · Σ_formants 1/(1 + ((k·f0 − F)/100)²)`, with formants (Hz): a = (700, 1220, 2600), i = (270, 2290, 3010), u = (300, 870, 2240).
  - Noise uses a seeded mulberry32 PRNG with Box–Muller. Pink noise is the Paul Kellet filter.
  - `addNoise` scales the noise RMS to `rms(x)/10^(snr/20)`.
- [x] **Step 4: Run the tests.** Expected: PASS. Then `npm run fixtures` and confirm both WAVs exist.
- [x] **Step 5: Commit.** `git commit -m "Add synthetic signal generator and WAV fixtures"`

---

### Task 4: `PitchAnalyzer` (shared analysis core)

**Files:**
- Create: `src/audio/pitch-core.ts`
- Test: `tests/unit/audio/pitch-core.test.ts`

**Interfaces:**
- Consumes: `pitchy` (`PitchDetector.forFloat32Array(n)`, `findPitch(input, sampleRate): [hz, clarity]`, which returns `[0, 0]` when nothing is found); Task 3 `synth`, `silence`, `concat`.
- Produces:

  ```ts
  export type PitchFrame = {
    t: number;          // seconds: centre of the analysis window = emittedAt − (windowSize/2)/sampleRate
    emittedAt: number;  // seconds: time of the sample after the last one analysed
    hz: number | null;  // null when pitchy returns 0
    clarity: number;    // 0..1
    rms: number;        // dBFS over the window, clamped to >= -120
  };
  export type AnalyzerMode = "normal" | "low";
  export class PitchAnalyzer {
    constructor(opts: { sampleRate: number });
    /** Feed samples; calls onFrame once per completed hop of 256 samples.
     *  `blockStartTime` = time (s) of input[0]. The frame object is REUSED: copy it to keep it. */
    process(input: Float32Array, blockStartTime: number, onFrame: (f: Readonly<PitchFrame>) => void): void;
    readonly mode: AnalyzerMode;
  }
  ```

- [x] **Step 1: Write the failing tests.** Feed signals in 128-sample blocks; collect copies of the frames.
  - `detects A3 at 48 kHz`: 1 s of `synth("saw", constant(220), …, 48000)`. The median `hz` of frames after 50 ms is within ±5 cents of 220.
  - `detects A3 at 44.1 kHz`: the same at `sampleRate: 44100`.
  - `frame timing`: frames are 256/sr apart (±1e-9). The first frame's `emittedAt` = `blockStartTime + 1024/sr` (the first full window), and its `t = emittedAt − 512/sr`.
  - `silence yields null hz`: every frame of 0.5 s of silence has `hz === null` and `rms === -120`.
  - `switches to low mode below 110 Hz`: on 1 s of E2 (`saw`, 82.41 Hz), `mode` becomes `"low"` and the median `hz` is within ±10 cents of 82.41. Feeding a following 1 s of A3 returns `mode` to `"normal"`.
  - `does not allocate per block`: after constructing the analyzer, replace `globalThis.Float32Array` with a `Proxy` whose `construct` trap counts calls. 1000 `process` calls → 0 constructs. Restore it in `finally`. If pitchy itself allocates, report it rather than working around it.
- [x] **Step 2: Run the tests.** `npx vitest run tests/unit/audio`. Expected: FAIL.
- [x] **Step 3: Implement.**
  - A 2048-sample ring buffer.
  - Two preallocated detectors (1024, 2048) and two preallocated window views (copy from the ring into a fixed `Float32Array` per size).
  - One reused frame object.
  - The mode switch counts consecutive frames with `hz < 110` (enter after 3) and switches back on the first frame with `hz > 130`.
  - RMS = `20·log10(sqrt(mean(x²)))`, clamped to −120.
- [x] **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Add allocation-free PitchAnalyzer with low-voice mode"`

---

### Task 5: `PitchEngine` (gates, octave guard, smoothing)

**Files:**
- Create: `src/domain/pitch/engine.ts`
- Test: `tests/unit/pitch/engine.test.ts`

**Interfaces:**
- Consumes: `PitchFrame` (Task 4; import the type only), `hzToMidi` (Task 2).
- Produces:

  ```ts
  export type EngineFrame = {
    t: number; emittedAt: number;
    voiced: boolean;
    midi: number | null;  // fractional MIDI after guard + median; null when !voiced
    clarity: number; rms: number;
  };
  export type EngineOptions = { noiseFloorDb?: number; gateAboveFloorDb?: number; clarityMin?: number; minHz?: number; maxHz?: number };
  export interface PitchEngine {
    push(f: Readonly<PitchFrame>): EngineFrame;   // returns a NEW object (main thread; allocation is fine)
    setNoiseFloor(db: number): void;
    reset(): void;
  }
  export function createPitchEngine(opts?: EngineOptions): PitchEngine;  // defaults: -70, 12, 0.90, 60, 1100
  ```

- **Pipeline order:** gate → octave guard → median-3.
  - **Octave guard:** if a gated-voiced frame's MIDI differs from the last accepted MIDI by 12 ± 1 semitones, it is *pending*; the guard emits the last accepted MIDI instead. On the 4th consecutive pending frame, accept the new octave.
  - **Median-3:** over the last 3 guard outputs. `voiced` = at least 2 of 3 are voiced; `midi` = the median of the voiced values (mean when two).

- [x] **Step 1: Write the failing tests.** Helper `f(hz, clarity = 0.95, rms = -30)`.
  - Gate:
    - `clarity 0.89 → voiced false`;
    - `rms -59 with floor -70 → voiced false`, while `rms -58 → voiced true` (after median fill);
    - `hz 59 → false`, `hz 1101 → false`;
    - `setNoiseFloor(-40)` then `rms -30 → false`.
  - Median: hz sequence giving MIDI `[57, 62, 57]` → third output `midi` ≈ 57.
  - Octave guard:
    - `[57,57,57,69,69,69,57]` → every output `midi` is 57 (±0.01) once voiced;
    - `[57,57,57,69,69,69,69,69,69]` → the last output `midi` is 69.
  - Voicing hangover: `[voiced, unvoiced, voiced]` → the third output is voiced; `[voiced, unvoiced, unvoiced]` → the third is unvoiced.
  - `reset()` clears history, so the next single voiced frame outputs `voiced false` (needs 2 of 3).
- [x] **Step 2: Run the tests.** Expected: FAIL.
- [x] **Step 3: Implement** per the pipeline order above.
- [x] **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Add PitchEngine with gates, octave guard and median smoothing"`

---

### Task 6: Synthetic accuracy harness (first accuracy run)

**Files:**
- Create: `tests/support/metrics.ts`, `tests/accuracy/synthetic.test.ts`
- Test: `tests/unit/support/metrics.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 4 and 5.
- Produces:

  ```ts
  export type Est = { t: number; midi: number | null };          // engine output
  export type Truth = (tSec: number) => number | null;            // MIDI, null = unvoiced
  export function rawPitchAccuracy(est: Est[], truth: Truth, skip?: (t: number) => boolean): number;   // share of truth-voiced frames estimated within ±50 cents
  export function octaveErrorRate(est: Est[], truth: Truth, skip?: (t: number) => boolean): number;    // share of truth-voiced frames off by 1200±50 cents (any whole octave)
  export function voicingFalseAlarm(est: Est[], truth: Truth): number;                                 // share of truth-unvoiced frames estimated voiced
  ```

- **Matrix:**
  - MIDI 40–76;
  - timbres `saw`, `vowel-a`, `vowel-i`, `vowel-u`, plus `vowel-a` with vibrato ±30 and ±60 cents at 5.5 Hz;
  - SNR clean / 30 / 20 / 10 dB (white and pink);
  - each note is 1 s of signal followed by 0.3 s of the same noise only.
  - Score from 50 ms after each onset (skip the onset). Truth MIDI follows the vibrato curve.
  - Run the matrix at 48 kHz, plus `saw` clean and 10 dB at 44.1 kHz.

- [x] **Step 1: Write the failing metric tests.** Hand-built `Est[]`:
  - a perfect estimate → RPA 1;
  - all off by +1200 cents → RPA 0 and octave rate 1;
  - +40 cents → counted correct; +60 cents → not correct;
  - noise segments estimated voiced in 1 of 10 frames → FA 0.1.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement the metrics.** **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Write `tests/accuracy/synthetic.test.ts`.**
  - It asserts the Global Constraints accuracy gates per condition group (clean; 10 dB), using clean thresholds for 30 and 20 dB.
  - It prints a summary table (`console.table`) of RPA, octave error rate and FA per timbre × SNR × sample rate. That table is the evidence for ADR-0002.
- [x] **Step 6: Run it.** `npx vitest run tests/accuracy` (give the test a 120 s timeout; the matrix is about 2,000 s of audio). Expected: PASS. If a gate fails, **do not loosen it**: report the table to the orchestrator, who consults `architect`, who decides whether to tune or try the YIN fallback.
- [x] **Step 7: Commit.** `git commit -m "Add synthetic pitch-accuracy harness with spec gates"`

---

### Task 7: AudioWorklet and `AudioEngine`

**Files:**
- Create: `src/audio/types.ts`, `src/audio/worklet/pitch-processor.ts`, `src/audio/engine.ts`
- Modify: `src/main.tsx` (expose `window.__scai = { engine }` only when the URL has `?debug=1`)
- Test: `tests/e2e/engine.spec.ts`

**Interfaces:**
- Consumes: `PitchAnalyzer` (Task 4), `createPitchEngine` / `EngineFrame` (Task 5).
- Produces:

  ```ts
  // src/audio/types.ts
  export type MicErrorKind = "denied" | "no-device" | "unknown";
  export class MicError extends Error { constructor(public kind: MicErrorKind, cause?: unknown); }
  // src/audio/engine.ts
  export interface AudioEngine {
    start(opts?: { deviceId?: string }): Promise<void>;                     // mic; must be called from a user gesture
    startWithSource(make: (ctx: AudioContext) => AudioNode): Promise<void>; // test and probe input
    stop(): Promise<void>;
    onFrame(cb: (f: EngineFrame) => void): () => void;                       // returns unsubscribe
    readonly context: AudioContext | null;
    readonly running: boolean;
  }
  export function createAudioEngine(): AudioEngine;
  ```

- **Worklet:** `registerProcessor("pitch-processor", …)`.
  - Each `process()` call passes channel 0 to `PitchAnalyzer.process(input, currentTime, onFrame)`. The `onFrame` callback is a bound method created once in the constructor, and it posts `{t, emittedAt, hz, clarity, rms}` through `this.port`.
  - Returns `true`. Never connected to `ctx.destination`.
- **Engine:**
  - Loads the worklet with `ctx.audioWorklet.addModule(processorUrl)`, where `import processorUrl from "./worklet/pitch-processor.ts?worker&url"`.
  - Calls `ctx.resume()` on start.
  - Maps the `getUserMedia` errors `NotAllowedError` → `"denied"` and `NotFoundError` / `OverconstrainedError` → `"no-device"`, anything else → `"unknown"`.
  - `stop()` stops tracks, closes the context and resets the engine.

- [x] **Step 1: Write the failing e2e test.** `test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=<abs path>/tests/fixtures/generated/tone-224hz.wav"] } })`.
  - Test `engine emits voiced A3 frames from the mic`: `goto("/?debug=1")`, then click a temporary `data-testid="debug-start"` button rendered only in debug mode, which calls `engine.start()`.
  - Evaluate: collect frames for 1500 ms through `window.__scai.engine.onFrame`.
  - Assert ≥ 100 frames, ≥ 50% voiced, the median voiced MIDI within 57.31 ± 0.15 (224 Hz), and `context.state === "running"`.
- [x] **Step 2: Run it.** `npx playwright test tests/e2e/engine.spec.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the worklet and engine per the Interfaces block. Run `npm run typecheck`; the worklet must compile under `tsconfig.worklet.json`.
- [x] **Step 4: Run the e2e test.** Expected: PASS, against the production build (the Playwright `webServer` runs `build` + `preview`). This proves `?worker&url` bundles the worklet with pitchy inlined.
- [x] **Step 5: Commit.** `git commit -m "Add AudioWorklet pitch processor and AudioEngine"`

---

### Task 8: Live pitch line screen

**Files:**
- Create: `src/ui/pitch-line/layout.ts`, `src/ui/pitch-line/PitchLine.tsx`, `src/ui/screens/LivePitch.tsx`, `src/ui/i18n/en.ts`
- Modify: `src/ui/App.tsx` (route `#/` → `LivePitch`), `src/main.tsx` (remove the temporary `debug-start` button), `tests/e2e/engine.spec.ts` (click the real "Start" button instead of `debug-start`)
- Test: `tests/unit/ui/layout.test.ts`, `tests/e2e/live-pitch.spec.ts`

**Interfaces:**
- Consumes: `AudioEngine`, `MicError` (Task 7); `noteName`, `feedbackZone` (Task 2); `EngineFrame` (Task 5).
- Produces:

  ```ts
  export type LayoutOpts = { now: number; historySec: number; width: number; height: number; midiLow: number; midiHigh: number };
  export function layoutPitchLine(frames: readonly EngineFrame[], opts: LayoutOpts): { segments: [number, number][][]; yOf(midi: number): number };
  // x = width·(1 − (now − t)/historySec); y = height·(1 − (midi − midiLow)/(midiHigh − midiLow));
  // frames older than historySec are dropped; an unvoiced frame ends the current segment.
  export const en: {
    start: string; stop: string; prompt: string;
    zone: Record<FeedbackZone, string>;
    micDenied: string; micMissing: string; micUnknown: string;
    targetLabel: string;
  };
  ```

- **Screen behaviour:**
  - The Start/Stop button calls `engine.start()` / `stop()`.
  - Target note: default A3 (MIDI 57), with "−" / "+" buttons (`aria-label` "Lower target" / "Raise target"), clamped to MIDI 40–76. The view spans target ±7 semitones.
  - The canvas redraws on `requestAnimationFrame` from a 10 s frame ring.
  - The readout shows `noteName(midi)` and a zone message computed with `feedbackZone(cents, 50, true)`, where `cents = (midi − target)·100`.
  - The zone sets a `data-zone` attribute plus a colour: green (on), amber with ↑/↓ (close), soft blue (far). **No red anywhere.**
- **Copy for `en.ts`** (the `voice-coach` agent must approve it before commit):
  - `start` "Start", `stop` "Stop", `prompt` "Press Start, then hum or sing \"ah\".", `targetLabel` "Target note".
  - `zone.on` "Right on!", `zone["close-high"]` "A little high, come down slightly", `zone["close-low"]` "A little low, come up slightly", `zone.far` "Find it with a slide".
  - `micDenied` "We couldn't hear your microphone. Allow mic access in your browser's address bar, then press Start again."
  - `micMissing` "No microphone found. Plug one in (wired earphones with a mic work great), then press Start."
  - `micUnknown` "Something stopped the microphone. Press Start to try again."

- [x] **Step 1: Write the failing unit tests** for `layoutPitchLine` with `width 1000, height 100, historySec 10, midiLow 50, midiHigh 64, now 20`:
  - a frame at `t 15, midi 57` → point `[500, 50]`;
  - a frame at `t 9` is dropped;
  - voiced, unvoiced, voiced → 2 segments;
  - `yOf(64) → 0`, `yOf(50) → 100`.
- [x] **Step 2: Write the failing e2e tests.**
  - `live line follows the voice` (fake mic `tone-224hz.wav`):
    - click Start;
    - within 3 s, the readout contains "A3" and `[data-zone]` is `on` with the text "Right on!";
    - click "Raise target" once (A#3) → `close-low`, "A little low, come up slightly";
    - click "Lower target" twice (G#3) → `far`, "Find it with a slide";
    - the canvas has non-blank pixels (`getImageData` sum > 0).
  - `mic errors show guidance`: `page.addInitScript` makes `navigator.mediaDevices.getUserMedia` reject with `new DOMException("", "NotAllowedError")` → after Start, `en.micDenied` is visible and Start is enabled again. Repeat with `NotFoundError` → `en.micMissing`.
  - `no red in feedback`: for each zone, the computed `color` of `[data-zone]` is not red (R > 180 with G < 100 and B < 100 fails the test).
- [x] **Step 3: Run the tests.** Expected: FAIL.
- [x] **Step 4: Implement** the layout, component, screen and i18n.
- [x] **Step 5: Run the tests.** `npm test && npm run test:e2e`. Expected: PASS.
- [x] **Step 6: Voice-coach review.** Dispatch `voice-coach` on `src/ui/i18n/en.ts` and `LivePitch.tsx` (copy and colours only). Apply its edits. If it changes a string, update the e2e assertions to match `en.ts` by reference (import `en`), not by literal.
- [x] **Step 7: Commit.** `git commit -m "Add live pitch line screen with feedback zones and mic error guidance"`

---

### Task 9: Latency probe and CI gate

**Files:**
- Create: `src/audio/latency-probe.ts`
- Modify: `src/main.tsx` (debug hook adds `measureLatency`)
- Test: `tests/e2e/latency.spec.ts`

**Interfaces:**
- Consumes: `AudioEngine.startWithSource`, `onFrame` (Task 7).
- Produces:

  ```ts
  export type LatencyReport = { trials: number; pipelineMs: { p50: number; p95: number; max: number }; renderMs: { p50: number; p95: number } };
  export function measurePipelineLatency(engine: AudioEngine, opts?: { trials?: number /*20*/; toneHz?: number /*220*/ }): Promise<LatencyReport>;
  ```

- **Method, per trial:**
  1. The source is an `OscillatorNode(toneHz, "sawtooth")` → `GainNode`, with gain 0.
  2. Schedule `gain.setValueAtTime(0.3, t0)` with `t0 = ctx.currentTime + 0.3`.
  3. Pipeline latency = `ctx.currentTime` read on the main thread when the **first `voiced` EngineFrame with `emittedAt ≥ t0`** arrives, minus `t0`.
  4. Render latency = `performance.now()` at the next `requestAnimationFrame` minus `performance.now()` at receipt.
  5. Set the gain back to 0, wait 300 ms, and repeat.
  - p50/p95 use nearest-rank.

- [x] **Step 1: Write the failing e2e test.** `pipeline latency p95 ≤ 30 ms`: `goto("/?debug=1")`, then `const r = await page.evaluate(() => window.__scai.measureLatency())`. Assert `r.trials === 20` and `r.pipelineMs.p95 <= 30`. `console.log` the report; it's the evidence for ADR-0002.
- [x] **Step 2: Run it.** Expected: FAIL (`measureLatency` is undefined).
- [x] **Step 3: Implement** `measurePipelineLatency` and wire it into the debug hook.
- [x] **Step 4: Run it.** Expected: PASS, with the report printed. If p95 > 30 ms, **don't raise the threshold**: report the numbers, and `architect` decides (e.g. hop 128, or dropping the median for display).
- [x] **Step 5: Commit.** `git commit -m "Add pipeline latency probe and CI gate"`

---

### Task 10: Browser storage spike (SQLite-wasm SAH pool + Kysely)

*Independent of Tasks 2–9; it can run in parallel after Task 1.*

**Files:**
- Create: `src/db/protocol.ts`, `src/db/worker.ts`, `src/db/client.ts`, `src/db/kysely-dialect.ts`, `src/ui/screens/DbSpike.tsx`
- Modify: `src/ui/App.tsx` (route `#/spike/db`)
- Test: `tests/unit/db/kysely-dialect.test.ts`, `tests/e2e/db-spike.spec.ts`

**Interfaces:**
- Consumes: `@sqlite.org/sqlite-wasm`:
  - `sqlite3InitModule()`;
  - `sqlite3.installOpfsSAHPoolVfs({ name: "scai", preserveOnInitFailure: true })` → `SAHPoolUtil`;
  - `new pool.OpfsSAHPoolDb("/scai.sqlite3")`;
  - `db.exec({ sql, bind, rowMode: "object", returnValue: "resultRows" })`, `db.changes()`;
  - `pool.exportFile("/scai.sqlite3")`, `pool.importDb("/scai.sqlite3", bytes)`.
- Consumes from Kysely: `Dialect`, `Driver`, `DatabaseConnection`, `QueryResult`, `CompiledQuery`, `SqliteAdapter`, `SqliteIntrospector`, `SqliteQueryCompiler`.
- Produces:

  ```ts
  // protocol.ts
  export type DbRequest =
    | { id: number; op: "open" }
    | { id: number; op: "query"; sql: string; params: readonly unknown[] }
    | { id: number; op: "export" }
    | { id: number; op: "import"; bytes: Uint8Array };
  export type OpenInfo = { sqliteVersion: string; vfs: "opfs-sahpool" };
  export type QueryOut = { rows: Record<string, unknown>[]; changes: number; lastInsertRowid: number };
  export type DbErrorCode = "init-failed" | "init-timeout" | "query-failed";
  export type DbResponse =
    | { id: number; ok: true; result: OpenInfo | QueryOut | Uint8Array | null }
    | { id: number; ok: false; error: { code: DbErrorCode; message: string } };
  // client.ts
  export class DbError extends Error { constructor(public code: DbErrorCode, message: string); }
  export interface DbClient {
    open(): Promise<OpenInfo & { persisted: boolean }>;        // also calls navigator.storage.persist(); rejects with DbError("init-timeout") after 5000 ms
    query(sql: string, params?: readonly unknown[]): Promise<QueryOut>;
    exportBytes(): Promise<Uint8Array>;
    importBytes(bytes: Uint8Array): Promise<void>;
  }
  export function createDbClient(worker?: Worker): DbClient;   // default: new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
  // kysely-dialect.ts
  export class WorkerSqliteDialect implements Dialect { constructor(client: Pick<DbClient, "query">); }
  ```

- **Driver rules:**
  - A single logical connection, guarded by a promise-queue mutex held from `acquireConnection` to `releaseConnection`, so transactions never interleave.
  - `beginTransaction` / `commitTransaction` / `rollbackTransaction` send `BEGIN` / `COMMIT` / `ROLLBACK`.
  - `executeQuery` maps to `{ rows, numAffectedRows: BigInt(changes), insertId: BigInt(lastInsertRowid) }`.
  - `streamQuery` throws `Error("streamQuery not supported")`.
- **Spike page** (`#/spike/db`):
  - shows `crossOriginIsolated: false`, then `Storage ready: opfs-sahpool (SQLite <version>)` and `Persistent storage: granted|not granted`;
  - creates `spike_counter(id INTEGER PRIMARY KEY, created_at TEXT NOT NULL)` if missing;
  - shows `Count: N` with an "Add one" button that inserts via Kysely;
  - an "Export backup" button shows `Exported <n> bytes` and triggers a download of `singing-coach-backup.sqlite`;
  - embeds `<iframe src="https://www.youtube-nocookie.com/embed/M7lc1UVf-VE" title="YouTube player test">` (the YouTube API demo video);
  - on `DbError`, shows "Couldn't open your saved data. Is the app open in another tab? Close it and reload." and never retries with `clearOnInit`.

- [x] **Step 1: Write the failing unit tests** with a fake `query` that records calls.
  - `selectFrom("spike_counter").select("id").where("id", "=", 3)` sends SQL containing `where "id" = ?` with params `[3]`, and maps rows through.
  - A transaction sends `BEGIN`, the inner query, then `COMMIT`. A throw inside sends `ROLLBACK`.
  - Two concurrent transactions run strictly one after the other: the recorded order is BEGIN, q1, COMMIT, BEGIN, q2, COMMIT.
- [x] **Step 2: Write the failing e2e tests.**
  - `storage works without cross-origin isolation next to a YouTube iframe`: `goto("/#/spike/db")`; expect "crossOriginIsolated: false" and "Storage ready: opfs-sahpool". Click "Add one" twice → "Count: 2". `page.reload()` → "Count: 2". Expect the iframe's `src` to start with `https://www.youtube-nocookie.com/embed/`.
  - `export produces a SQLite file`: click "Export backup", then `download.path()`. The first 16 bytes equal `"SQLite format 3\u0000"`.
  - `second tab reports locked storage`: with the first page open and ready, open `context.newPage()` at the same URL → it shows the "open in another tab" message within 7 s. The first page still shows "Count: 2".
- [x] **Step 3: Run the tests.** Expected: FAIL.
- [x] **Step 4: Implement** the protocol, worker, client, dialect and page per the Interfaces block. The worker opens the DB on the first `open` request. Typecheck the worker under `tsconfig.worker.json`.
- [x] **Step 5: Run the tests.** `npm test && npx playwright test tests/e2e/db-spike.spec.ts`. Expected: PASS.
  - If SAH pool init fails **without** COOP/COEP: record the exact error and **stop**. That outcome decides ADR-0001 (Dexie fallback), so don't add headers as a workaround.
- [ ] **Step 6: Manual check** (owner TODO: not possible in the cloud session; see ADR-0001) on the preview build in Firefox (and Safari, if available): the same flow. Note the results for the ADR.
- [x] **Step 7: Commit.** `git commit -m "Spike SQLite-wasm SAH pool storage with Kysely dialect"`

---

### Task 11: Deploy to GitHub Pages, ADRs and docs

**Files:**
- Modify: `.github/workflows/ci.yml` (add the `deploy` job), `CLAUDE.md` (Commands section), `README.md` (Run locally)
- Create: `docs/adr/0001-browser-storage.md`, `docs/adr/0002-live-pitch-engine.md`

**Interfaces:**
- Consumes: CI evidence from Tasks 6, 9 and 10 (accuracy table, latency report, storage e2e results and the manual browser notes).

- [x] **Step 1: Add the deploy job.**
  - Runs on `push` to `main` only, after the test job passes.
  - Builds with `BASE_PATH=/singing-coach-ai/`.
  - Uses `actions/configure-pages`, `actions/upload-pages-artifact` (path `dist`) and `actions/deploy-pages`.
  - `permissions: { pages: write, id-token: write }`, `environment: github-pages`.
- [x] **Step 2: Write the ADRs.** Dispatch `architect`. (ADR-0002 done here; ADR-0001 belongs to the parallel Task 10 session)
  - **ADR-0001 (storage):** Context (D5, no COOP/COEP, YouTube); Decision (keep the SQLite-wasm SAH pool, or switch to Dexie); Evidence (Task 10 tests, the browsers checked, behaviour with two tabs); Consequences (one-tab rule, backup flow).
  - **ADR-0002 (live pitch engine):** parameters as built; the Task 6 accuracy table; the Task 9 latency report; known limits (Bluetooth, Safari).
  - Status for both: Accepted.
- [x] **Step 3: Update the docs.**
  - `CLAUDE.md` Commands: replace "planned" with the real scripts, including `npm run fixtures`.
  - `README.md`: Node 22, `npm install`, `npm run dev`, then open `http://localhost:5173` (the mic works on localhost).
- [ ] **Step 4: Verify the deployment.** After merging to `main`, the Actions run is green, and `https://jamesmarcooo.github.io/singing-coach-ai/` loads. With a real mic and headphones, press Start, sing, and see the line move with a correct note name. `#/spike/db` shows "Storage ready".
- [ ] **Step 5: Manual latency sanity check** (spec §10.2 release item): hum a sudden note on and off. The line must feel immediate. Record the browser and mic used in ADR-0002.
- [x] **Step 6: Commit.** `git commit -m "Deploy to GitHub Pages and record week-1 decisions (ADR-0001, ADR-0002)"` (ADR-0002 done here; ADR-0001 belongs to the parallel Task 10 session)

---

## Week-1 exit criteria (spec §13)

- [ ] The live pitch line works on the deployed GitHub Pages site (Task 11, Step 4).
- [ ] The latency test runs in CI and passes its gate (Task 9).
- [ ] The accuracy gates pass on the synthetic set in CI (Task 6).
- [ ] ADR-0001 (storage) and ADR-0002 (pitch engine) are merged (Task 11).
