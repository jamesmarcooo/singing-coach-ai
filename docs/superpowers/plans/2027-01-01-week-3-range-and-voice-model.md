# Week 3: Range Test and Voice Model — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a warm-up, the learner takes a guided range test. It covers a speaking-pitch probe, sirens and stepped sustained notes, and stops before strain. The test finds the full range, the comfortable range and a *likely* voice type, shown on a keyboard strip. A per-semitone voice model starts learning from the results.

**Architecture:**
- **Pure domain code** in `src/domain/range/` and `src/domain/voice-model/`: stable-note segmentation, range analysis, voice type, the stepping protocol with H3/H5 stops, and the Beta posterior. All of it is unit-tested against synthetic singing that runs through the real `PitchAnalyzer` and `PitchEngine`.
- **Storage:** `Repo` gains range results and `note_stats`.
- **Screens:** a range test screen and a result screen reuse the engine, `ToneGenerator`, session store and `PitchLine`.
- **Test singer:** a debug-only fake singer (an oscillator driven by the screen's current target) makes the whole flow deterministic in e2e tests.
- **Week 2 follow-ups:** the ones Week 3 relies on are folded into Task 1.

**Tech Stack:** as built (Vite 8, React 19, TS 6.0, Vitest 5, Playwright 1.66, Kysely 0.29, sqlite-wasm 3.55).

**Spec:** `docs/superpowers/specs/2026-12-30-singing-coach-ai-design.md`. This plan covers §13 week 3: M7, M8, S8; §2.3 journey J2; §3.5 H2, H3, H5, H6; §6.2.

Also read:
- `docs/superpowers/plans/2026-12-31-week-2-first-run.md` → **Execution notes** (rulings and Week 3 follow-ups);
- `docs/adr/0002-live-pitch-engine.md` (D10–D13, and the latency "watch" note).

## Prerequisites

- PR #12 is merged; `main` is at `a1285e8` or later.
- Set the commit identity in every session: `git config user.name "jamesmarcooo"` and `git config user.email "87766126+jamesmarcooo@users.noreply.github.com"`.
- Run e2e with `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` and `--trace off`. The latency spec runs on its own, last (ADR-0002 D12). GitHub Actions is blocked by billing, so local runs are the evidence.

## Global Constraints

- Everything in the Week 1 and Week 2 Global Constraints still holds: licences, no COOP/COEP, no new hosts, mic constraints, no worklet allocations, all copy in the i18n module approved by `voice-coach`, banned words, never red, and `Repo` as the only data path.
- **Gates:**
  - latency p95 ≤ 30 ms;
  - accuracy pooled RPA ≥ 0.90 clean and ≥ 0.80 at 10 dB, with octave errors ≤ 2% and ≤ 4%.
  - Latency margin is small (p95 27.98 ms at the end of Week 2). If p95 is ≥ 27.98 ms in 3 of 5 solo runs, log per-trial timings as ADR-0002 Evidence describes and get an `architect` ruling. **Never raise the limit.**
- **H2:** the range test is locked unless a warm-up **ended** in the last **30 minutes**. "Ended" = the latest `started_at + duration_ms` of a W-card attempt in a session with `warmup_done = 1` (Task 1 fixes `lastWarmupDoneAt`).
- **H3:** sustains stop climbing (or descending) after **2 failed attempts at the same note**, when the strain proxy fires, or when the learner taps "That's enough". That button is always visible during sirens and sustains.
  - Copy: "Stop when it starts to feel like effort."
- **H5 (strain proxy):** it fires on a sustain at the current phase's top (or bottom) 3 semitones when:
  - **rms ≥ session-median rms + 6 dB and σ > 40 cents**, or
  - **≥ 3 consecutive failed attempts at the same note** (H3 normally stops first).

  It only ends a phase; it never pushes. The learner sees "Let's ease off the high notes for today." It never says "straining".
- **H6:** after the test, recommend the W4 cool-down (skippable).
- **H9:** nothing rewards loudness.
- **Test protocol:**
  1. **Speaking probe:** "Count from 1 to 5 out loud in your normal voice", **5 s** capture.
  2. **Sirens:** **2 low→high, then 2 high→low** on "oo", each in a **6 s** window.
  3. **Sustains:** step by **1 semitone**: **up first, starting at `speakingMidi` itself (at most +18), then down, starting at `speakingMidi − 1` (at most −15)**. The speaking note is sung, so the comfortable span isn't broken in the middle.
     - Each step: the reference tone plays for **1000 ms** in the learner's octave (the target note itself), then a **3.5 s** window to hold.
     - A **success** is a stable run of **≥ 1.5 s** with **σ ≤ 30 cents** whose median is **within ±100 cents of the target, not octave-folded** (range needs the real octave).
     - A failure is retried once.
- **Stable note** (§6.2): a run of voiced frames **≥ 300 ms** that stays within **±50 cents of its own median**.
- **Full range** (§6.2): `[min, max]` of stable-note medians. An extreme counts only if another stable note within **1 semitone** of it comes from a **different run**. A run is one siren pass or one sustain attempt.
- **Comfortable range** (§6.2, with a deviation): the widest contiguous semitone span where **every semitone has a successful sustain with no strain flag**.
  - §6.2 asks for ≥ 2 successful sustains per semitone. The protocol sings each note once (or twice on failure) to keep the test at about 5 min, so the second piece of evidence comes from the voice model over later sessions (S8). This deviation is recorded in ADR-0003 (Task 3).
  - **Fallback when sustain data is thin** (fewer than 3 successful semitones): the full range shrunk by **3 semitones at each end**, or the full range itself if it is narrower than 7 semitones.
- **Voice type** (§6.2, with a deviation): male bands for the MVP (spec §2.1):
  - **Bass E2–E4 (40–64, centre 52)**, **Baritone A2–A4 (45–69, centre 57)**, **Tenor C3–C5 (48–72, centre 60)**.
  - **Rule:** take the comfortable range's midpoint `m = (low + high) / 2` and its distance to each band centre.
    - **"likely X"** when the nearest centre is at least **1.0 semitone** closer than the second nearest;
    - otherwise **"between X and Y"** (the two nearest, nearest first);
    - no type at all when the comfortable range is narrower than **5 semitones**.
  - **Why it differs from the spec:** §6.2 uses the overlap |comfortable ∩ band| / |comfortable ∪ band|. The bands are 25 semitones wide and overlap heavily, so a typical beginner's comfortable range of about 14 semitones scores the same for every band. For example, 48–62 scores 0.60 for all three, so the rule could almost never say "likely". Recorded in ADR-0003.
  - It is used only for labels and reference-tone octaves, **never to gate content**.
  - Required copy nearby: "Your range grows with training. This is today's snapshot."
- **Voice model (S8, §6.2):** a per-semitone Beta posterior in `note_stats`.
  - **Priors:** comfortable α = 3, β = 1; full minus comfortable α = 1, β = 2; outside α = 0.5, β = 3.
  - **Updates:** a scored note event ≥ **250 ms** counts as a hit when `score ≥ 0.7`, otherwise a miss, on its rounded target semitone.
  - **Decay:** ×**0.97** per whole week since `settings.voiceModelDecayedAt`, applied lazily on load.
  - **Learned comfortable range:** the widest contiguous span with posterior mean ≥ **0.70** and α + β ≥ **6**. Where α + β < 6, fall back to the latest range test's membership.
  - **Stretch ceiling** = learned comfortable top + **2**.
  - Octave-folded events (the baseline's P1) **do not** update the model.
- **Atomic results:** the range result, its attempts, note events and `note_stats` updates are written in **one transaction**, only when the test completes. An abandoned test writes no range result and leaves `note_stats` unchanged.

## Review Focus

1. **Singing an octave below the reference tone** (common for male beginners).
   - Expected: that step is a miss at the target, but the stable note still counts as evidence for the full range; the flow doesn't stall or scold.
   - → Task 3 test `octave-low sustain is a miss but widens full range`; Task 4 test `octave-low answers end the phase after two tries`.
2. **Silence at a step** (the learner stops or gets shy).
   - Expected: it counts as a failed attempt; two silences end the phase gently; the test still reaches a result.
   - → Task 4 test `silence twice ends the phase`; Task 7 e2e `silent singer still gets a result`.
3. **Reload or leave mid-test.**
   - Expected: no `range_result` row; `note_stats` is unchanged; the next visit starts fresh.
   - → Task 5 test `nothing is written until completion`; Task 7 e2e `reload mid-test writes nothing`.
4. **Warm-up missing or older than 30 minutes.**
   - Expected: the range test is locked, with a "Warm up first" path that returns to the range test afterwards.
   - → Task 1 test `lastWarmupDoneAt is the warm-up's end`; Task 7 e2e `locked without a recent warm-up`.
5. **Thin data** (only a few stable notes, or a very narrow range).
   - Expected: the fallback comfortable-range rule applies; no voice type is claimed; the copy asks for more singing next time rather than implying a problem.
   - → Task 3 tests `thin sustain data uses the fallback` and `narrow range claims no voice type`; Task 8 e2e.

## File map

| Path | Responsibility | Task |
|---|---|---|
| `src/i18n/en.ts` (moved from `src/ui/i18n/en.ts`), `src/db/repo.ts`, `src/ui/screens/Warmup.tsx`, `src/ui/screens/Baseline.tsx`, `src/ui/mic-fallback.tsx` | Week 2 follow-ups (H2 timestamp, warm-up robustness, fallback-mic notice, engine off during the listening game, neutral i18n module) | 1 |
| `src/ui/pitch-line/layout.ts`, `src/ui/pitch-line/PitchLine.tsx`, `src/ui/screens/LivePitch.tsx` | Lane tolerance and lane in the singer's octave | 2 |
| `src/domain/range/stable.ts`, `src/domain/range/analyse.ts`, `src/domain/range/voice-type.ts`, `tests/support/singer.ts`, `docs/adr/0003-range-test.md` | Stable notes, full and comfortable range, voice type | 3 |
| `src/domain/range/protocol.ts`, `src/domain/range/strain.ts` | Stepping protocol, H3 stops, H5 proxy | 4 |
| `src/domain/voice-model/model.ts`, `src/db/migrations/0002_voice_model.ts`, `src/db/repo.ts` | Beta posterior, decay, atomic range save | 5 |
| `src/debug/fake-singer.ts`, `src/debug.ts`, `src/main.tsx` | Deterministic test singer (debug only) | 6 |
| `src/ui/screens/RangeTest.tsx`, `src/ui/range-flow.ts` | J2 flow: gate → probe → sirens → sustains → cool-down → save | 7 |
| `src/ui/keyboard/KeyboardStrip.tsx`, `src/ui/keyboard/layout.ts`, `src/ui/screens/RangeResult.tsx`, `src/ui/screens/Home.tsx` | M8 strip, result screen, Home entry | 8 |

**Ordering and parallelism:**
- **Track A:** Task 1 → Task 2 (UI hygiene).
- **Track B:** Tasks 3, 4, 5 (pure domain and data), independent of Track A.
- **Then** Tasks 6 → 7 → 8, which need both tracks.
- Suggested split: two parallel sessions (A: Tasks 1–2; B: Tasks 3–5), then one session for Tasks 6–8. Expect small conflicts in the i18n module, `src/ui/App.tsx` and `src/debug.ts`; keep both sides. Track A moves `en.ts`, so Track B must import copy only through `src/i18n/en.ts`. If Track A hasn't merged yet, Track B adds the same path as a re-export shim, and the merge keeps the real file.

---

### Task 1: Week 2 follow-ups that Week 3 relies on

**Files:**
- Move: `src/ui/i18n/en.ts` → `src/i18n/en.ts` (update every import; no re-export left behind)
- Create: `src/ui/mic-fallback.tsx`
- Modify: `src/db/repo.ts`, `src/ui/screens/Warmup.tsx`, `src/ui/screens/Baseline.tsx`, `src/ui/screens/LivePitch.tsx`, `src/ui/App.tsx`
- Test: `tests/unit/db/repo.test.ts`, `tests/e2e/warmup.spec.ts`, `tests/e2e/baseline.spec.ts`

**Interfaces:**
- Consumes: `Repo`, `appSession`, `startEngineWithSavedMic` (returns whether it fell back to the default mic; see MicCheck's `micFallbackNotice`).
- Produces:

  ```ts
  // repo.ts: sessions.lastWarmupDoneAt() now returns the END of the latest completed warm-up:
  //   MAX(attempt.started_at + attempt.duration_ms) over attempts with exercise_id IN ('W1','W2','W3','W4')
  //   in sessions with warmup_done = 1; null if none.
  // mic-fallback.tsx
  export function MicFallbackNotice(props: { fellBack: boolean }): JSX.Element | null;  // en.micFallbackNotice + link "#/mic-check"
  // App.tsx: new route "#/warmup/range" = Warmup that goes to "#/range" when done or skipped
  ```

- **Warm-up robustness:**
  - retry a failed `appSession.begin()` once, then show `en.dbError`;
  - don't show `warmupDone` when `markWarmupDone` fails (show `en.dbError`).
- **Baseline:** stop the engine before `pairIntro`, so talking during the listening game doesn't count as voiced time. Restart it with saved settings if the flow needs the mic again.
- **Fallback notice:** show `MicFallbackNotice` in Warmup, Baseline and LivePitch whenever the engine started on the default mic instead of the saved one.

- [x] **Step 1: Write the failing tests.**
  - Unit: `lastWarmupDoneAt is the warm-up's end`. Session started at 10:00; W1, W2, W4 attempts at 10:01 (45 s), 10:02 (45 s), 10:03 (30 s); `warmup_done = 1` → 10:03:30. A session without `warmup_done` is ignored.
  - E2E (`?debug=1&fast=1`):
    - `warm-up then range route`: finishing `#/warmup/range` lands on `#/range`;
    - `voiced time has an upper bound`: after one fast card with `tone-224hz.wav`, `voiced_seconds` ≤ the wall-clock card time + 0.5 s;
    - `no voiced time during the listening game`: `voiced_seconds` doesn't increase between `pairIntro` and the result;
    - `fallback notice`: with a saved `micDeviceId` that doesn't exist, the Warmup screen shows `micFallbackNotice`.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run the full suite.** Expected: PASS, with no import of `src/ui/` left under `src/domain/` (add an ESLint `no-restricted-imports` rule for `src/domain/**`).
- [x] **Step 5: Commit.** `git commit -m "Fix H2 warm-up timestamp and tidy Week 2 follow-ups before the range test"`

---

### Task 2: Lane tolerance and the lane in the singer's octave

**Files:**
- Modify: `src/ui/pitch-line/layout.ts`, `src/ui/pitch-line/PitchLine.tsx`, `src/ui/screens/LivePitch.tsx`
- Test: `tests/unit/ui/lane.test.ts`, `tests/e2e/live-pitch.spec.ts`

**Interfaces:**
- Produces:

  ```ts
  export function laneCentre(targetMidi: number, frames: readonly EngineFrame[], now: number, octaveFold: boolean): number;
  // octaveFold=false → targetMidi. octaveFold=true → targetMidi + 12·round((v − targetMidi)/12), where v is the median voiced midi
  // of frames in the last 1 s; targetMidi if there are none. So the band follows the octave the learner is singing in.
  type Props = { ring: FrameRing; targetMidi: number | null; tolCents?: number /*50*/; octaveFold?: boolean /*false*/ };
  ```

- LivePitch passes `octaveFold: true` (its zones are octave-folded), which fixes Week 2 Ruling 12: no more "Right on!" while the line sits off the band. The range test (Task 7) will pass `octaveFold: false` and `tolCents: 100`.

- [x] **Step 1: Write the failing tests.**
  - `laneCentre(57, voice at 45.2 for 1 s, …, true) → 45`;
  - the same with `false` → 57;
  - no voiced frames → 57;
  - a voice at 63.4 with target 57 → 69 (round(0.533) = 1);
  - a voice at exactly 63 → 69 (pins JS `Math.round`: 0.5 rounds up);
  - E2E: with `tone-224hz.wav` and target A2 (45) in LivePitch, the band's y-centre is within 2 px of the voice line's y.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** The lane height = `tolCents` / 100 semitones on each side. **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Draw the target lane in the singer's octave with a configurable tolerance"`

---

### Task 3: Stable notes, range analysis and voice type (pure) + ADR-0003

**Files:**
- Create: `src/domain/range/stable.ts`, `src/domain/range/analyse.ts`, `src/domain/range/voice-type.ts`, `tests/support/singer.ts`, `docs/adr/0003-range-test.md`
- Test: `tests/unit/range/stable.test.ts`, `tests/unit/range/analyse.test.ts`, `tests/unit/range/voice-type.test.ts`, `tests/accuracy/range-fixtures.test.ts`

**Interfaces:**
- Consumes: `EngineFrame`; `tests/support/signals.ts` (`synth`, `vibrato`, `concat`, `silence`, `addNoise`); `PitchAnalyzer`, `createPitchEngine`.
- Produces:

  ```ts
  export type StableNote = { runId: string; startT: number; endT: number; medianMidi: number; sdCents: number };
  export function stableNotes(frames: readonly EngineFrame[], runId: string,
    opts?: { minSec?: number /*0.3*/; tolCents?: number /*50*/ }): StableNote[];
  export type SustainResult = { runId: string; targetMidi: number; success: boolean; heldSec: number;
                                stableMidi: number | null; sdCents: number | null; meanRmsDb: number | null; strained: boolean };
  export function judgeSustain(frames: readonly EngineFrame[], runId: string, targetMidi: number, windowStart: number,
    opts?: { windowSec?: number /*3.5*/; holdSec?: number /*1.5*/; maxSdCents?: number /*30*/; tolCents?: number /*100*/ }): Omit<SustainResult, "strained">;
  // success = the longest stable run in the window is ≥ holdSec, σ ≤ maxSdCents, |median − target| ≤ tolCents (NOT folded)
  export type MidiRange = { low: number; high: number };               // whole semitones, inclusive
  export type RangeAnalysis = { full: MidiRange | null; comfortable: MidiRange | null; comfortableSource: "sustains" | "fallback" | null };
  export function analyseRange(stable: readonly StableNote[], sustains: readonly SustainResult[]): RangeAnalysis;
  export type VoiceTypeId = "bass" | "baritone" | "tenor";
  export type VoiceTypeGuess = { kind: "likely"; type: VoiceTypeId } | { kind: "between"; types: [VoiceTypeId, VoiceTypeId] } | { kind: "none" };
  export const VOICE_BAND_CENTRES: Record<VoiceTypeId, number>;   // { bass: 52, baritone: 57, tenor: 60 }
  export function guessVoiceType(comfortable: MidiRange | null): VoiceTypeGuess & { distances: Record<VoiceTypeId, number> | null };
  // tests/support/singer.ts — synthetic singer for fixtures
  export type SingerSpec = { comfortable: MidiRange; full: MidiRange; timbre?: "vowel-a" | "vowel-u"; vibratoCents?: number };
  export function sirenAudio(spec: SingerSpec, up: boolean, sampleRate: number): Float32Array;
  // 0.5 s held at the start extreme (±20 cents wobble), a 4 s glide, then 0.5 s held at the other extreme. Real singers
  // linger at the ends; without the holds a siren yields no stable note and can't show the extremes
  export function sustainAudio(spec: SingerSpec, targetMidi: number, sampleRate: number): Float32Array;
  // inside comfortable: a steady 2.5 s note at the target (±vibrato); inside full but outside comfortable: 1.0 s then drift and stop;
  // outside full: an octave-low note, or silence if that is also outside full
  ```

- [x] **Step 1: Write the failing unit tests** (hand-built frames at a 128/48000 s hop).
  - `stableNotes`: 0.4 s at 50 ± 20 cents → one note with median 50; 0.2 s → none; a jump of 80 cents mid-run → two notes, or none if each is under 0.3 s.
  - `judgeSustain`:
    - 2 s at the target ± 15 cents → success;
    - 1.2 s → fail;
    - 2 s at target − 1200 cents → fail, with `stableMidi` = target − 12 (**octave-low sustain is a miss but widens full range**);
    - silence → fail with `stableMidi: null`.
  - `analyseRange`:
    - extremes need support from a different run within 1 semitone (a single-run outlier is ignored);
    - comfortable = the widest contiguous span of successful, unstrained sustains;
    - **thin sustain data uses the fallback**: 2 successes → full shrunk by 3 on each side (full width 12 → 6);
    - full width 6 → comfortable = full.
  - `guessVoiceType`:
    - comfortable 48–62 (midpoint 55; distances bass 3, baritone 2, tenor 5) → `likely baritone`;
    - 52–67 (59.5) → `likely tenor`;
    - 47–62 (54.5; bass 2.5, baritone 2.5) → `between bass and baritone`;
    - 45–58 (51.5) → `likely bass`;
    - **narrow range claims no voice type**: width < 5 → `none`.
- [x] **Step 2: Write the failing fixture test** `tests/accuracy/range-fixtures.test.ts`.
  - For singers `{ comfortable: 48–62, full: 43–66 }` (baritone-ish) and `{ comfortable: 52–67, full: 48–70 }` (tenor-ish), at 48 kHz and 44.1 kHz, clean and at 20 dB SNR: run 4 sirens plus the sustains a protocol would request, through `PitchAnalyzer → PitchEngine`, then `analyseRange`.
  - Expect full within **±1 semitone** of the spec, comfortable within **±1**, and the expected `likely` voice type.
  - This is the week's exit criterion "range test on fixtures yields expected ranges".
- [x] **Step 3: Run the tests.** Expected: FAIL. **Step 4: Implement.** **Step 5: Run the tests.** Expected: PASS.
- [x] **Step 6: ADR-0003.** Dispatch `architect` to write `docs/adr/0003-range-test.md`: the protocol, the comfortable-range deviation from §6.2 (one success per semitone, with the second piece of evidence from S8), the voice-type deviation (nearest band centre instead of the overlap score, with the 48–62 example), the non-folded sustain tolerance, male-only bands for the MVP, and the fixture results table. Status: Accepted.
- [x] **Step 7: Commit.** `git commit -m "Add stable-note, range and voice-type analysis with synthetic-singer fixtures (ADR-0003)"`

---

### Task 4: Stepping protocol, H3 stops and the H5 strain proxy (pure)

**Files:**
- Create: `src/domain/range/protocol.ts`, `src/domain/range/strain.ts`
- Test: `tests/unit/range/protocol.test.ts`, `tests/unit/range/strain.test.ts`

**Interfaces:**
- Consumes: `SustainResult` (Task 3, minus `strained`).
- Produces:

  ```ts
  export function strainFlag(result: Omit<SustainResult, "strained">, ctx: { phase: "up" | "down"; phaseExtremeMidi: number;
    sessionMedianRmsDb: number | null; consecutiveFailsAtNote: number }): boolean;
  // true iff |target − phaseExtreme| ≤ 2 (the top/bottom 3 semitones reached so far in this phase) AND
  //   ((meanRmsDb ≥ sessionMedianRmsDb + 6 AND sdCents > 40) OR consecutiveFailsAtNote ≥ 3)
  export type ProtocolStep = { phase: "up" | "down"; targetMidi: number; attempt: 1 | 2 } | { phase: "done"; endedBy: EndReason[] };
  export type EndReason = "two-fails" | "strain" | "learner-stop" | "limit";
  export interface RangeProtocol {
    current(): ProtocolStep;
    record(result: SustainResult): void;   // advances: success → next semitone; fail → same note attempt 2; second fail → phase ends ("two-fails")
    learnerStop(): void;                   // ends the current phase ("learner-stop"); during "up" it moves on to "down"
    readonly results: readonly SustainResult[];
  }
  export function createRangeProtocol(opts: { speakingMidi: number; maxUp?: 18; maxDown?: 15 }): RangeProtocol;
  // up: speaking … speaking+maxUp; then down: speaking−1 … speaking−maxDown; a strained result ends the phase ("strain")
  ```

- [x] **Step 1: Write the failing tests.**
  - Protocol:
    - the first step is `{ phase: "up", targetMidi: speakingMidi, attempt: 1 }`;
    - all successes → up runs speaking…+18 (`limit`), then down speaking−1…−15 (`limit`), then `done` with `["limit", "limit"]`;
    - fail, then success on attempt 2 → continues upward;
    - fail twice at speaking + 5 → down starts at speaking − 1 (`two-fails`);
    - **silence twice ends the phase** (results with `stableMidi: null`);
    - **octave-low answers end the phase after two tries**;
    - `learnerStop()` during up → down begins; during down → `done`;
    - a strained result → the phase ends with `strain`, even on its first attempt.
  - `strainFlag`:
    - rms +7 dB with σ 45 at the extreme → true;
    - rms +7 dB with σ 20 → false;
    - rms +5 dB with σ 45 → false;
    - 3 semitones below the extreme → false;
    - `consecutiveFailsAtNote` 3 at the extreme → true;
    - `sessionMedianRmsDb` null → only the fails rule applies.
- [x] **Step 2: Run the tests.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run the tests.** Expected: PASS.
- [x] **Step 5: Voice-coach review** of the protocol constants (steps, limits, hold times): a ruling only, no copy yet.
- [x] **Step 6: Commit.** `git commit -m "Add range stepping protocol with H3 stops and the H5 strain proxy"`

---

### Task 5: Voice model (S8) and the atomic range save

**Files:**
- Create: `src/domain/voice-model/model.ts`, `src/db/migrations/0002_voice_model.ts`
- Modify: `src/db/repo.ts`, `src/db/migrate.ts`, `src/db/schema.ts`
- Test: `tests/unit/voice-model/model.test.ts`, `tests/unit/db/range-repo.test.ts`

**Interfaces:**
- Consumes: `MidiRange`, `SustainResult`, `RangeAnalysis`, `VoiceTypeGuess` (Task 3); `NewAttempt`, `NewNoteEvent`.
- Produces:

  ```ts
  export type NoteStat = { midi: number; alpha: number; beta: number; n: number; sumAbsCents: number; biasCents: number; lastSeen: string | null };
  export function priorFor(midi: number, comfortable: MidiRange | null, full: MidiRange | null): { alpha: number; beta: number };
  export function applyEvents(stats: ReadonlyMap<number, NoteStat>, events: readonly { targetMidi: number; durMs: number; score: number; meanCents?: number }[],
    seed: { comfortable: MidiRange | null; full: MidiRange | null }, nowIso: string): Map<number, NoteStat>;  // pure; missing notes start at their prior
  export function decay(stats: ReadonlyMap<number, NoteStat>, weeks: number): Map<number, NoteStat>;     // α, β × 0.97^weeks
  export function hitProb(s: NoteStat): number;                                                          // α / (α + β)
  export function learnedComfortable(stats: ReadonlyMap<number, NoteStat>, rangeComfortable: MidiRange | null): MidiRange | null;
  export function stretchHigh(comfortable: MidiRange | null): number | null;                              // high + 2
  // repo.ts additions
  interface Repo {
    range: {
      saveCompleted(input: { sessionId: number; analysis: RangeAnalysis; voiceType: VoiceTypeGuess;
        speakingMidi: number; attempts: readonly { attempt: NewAttempt; notes: readonly NewNoteEvent[] }[] }): Promise<number>;
      // ONE transaction: range_result row, attempts and note events, note_stats upserts (applyEvents seeded by this analysis), profile.speaking_midi
      latest(): Promise<(RangeAnalysis & { voiceType: VoiceTypeGuess; createdAt: string }) | null>;   // from ended sessions only
    };
    voiceModel: { load(nowIso: string): Promise<Map<number, NoteStat>> };   // applies lazy decay and persists it, with settings.voiceModelDecayedAt
  }
  ```

- **Migration `0002_voice_model`:**
  - adds `range_result.voice_type_json TEXT` to hold the full `VoiceTypeGuess`; the existing `voice_type` / `voice_type_confidence` columns get the summary (`"baritone"` / `"likely"`, `"baritone|tenor"` / `"between"`, or null / `"none"`);
  - adds the `settings` key `voiceModelDecayedAt` (data, not DDL).

- [x] **Step 1: Write the failing model tests.**
  - Priors per band.
  - `applyEvents`:
    - a 300 ms event with score 0.8 → α + 1;
    - score 0.6 → β + 1;
    - 200 ms → ignored;
    - the target is rounded (57.4 → 57);
    - an untouched note keeps its prior.
  - `decay(…, 2)` → × 0.9409.
  - `learnedComfortable`:
    - a span with means ≥ 0.70 and α + β ≥ 6 wins;
    - notes with α + β < 6 fall back to range-test membership;
    - a gap breaks contiguity.
  - `stretchHigh(48–62) → 64`.
- [x] **Step 2: Write the failing repo tests** (Node client).
  - `saveCompleted` writes everything in one transaction. Force a failing note event → no `range_result`, no attempts, `note_stats` unchanged (**nothing is written until completion**; also covers partial failure).
  - `latest()` ignores sessions without `ended_at`.
  - `voiceModel.load` applies decay once per elapsed week and is idempotent within the same week.
- [x] **Step 3: Run the tests.** Expected: FAIL. **Step 4: Implement.** **Step 5: Run the tests.** Expected: PASS.
- [x] **Step 6: Commit.** `git commit -m "Add the per-semitone voice model and an atomic range-result save"`

---

### Task 6: Deterministic test singer (debug only)

**Files:**
- Create: `src/debug/fake-singer.ts`
- Modify: `src/debug.ts`, `src/main.tsx`
- Test: `tests/e2e/fake-singer.spec.ts`

**Interfaces:**
- Consumes: `AudioEngine.startWithSource`.
- Produces:

  ```ts
  export type FakeSingerSpec = { comfortable: MidiRange; full: MidiRange; speakingMidi: number } | "silent";
  export type SingCue =
    | { kind: "speak" } | { kind: "siren"; up: boolean; seconds: number }
    | { kind: "sustain"; targetMidi: number; seconds: number } | { kind: "rest" };
  export interface FakeSinger { cue(c: SingCue): void }   // drives an OscillatorNode (sawtooth → 2 kHz low-pass) through a GainNode
  export function installFakeSinger(engine: AudioEngine, spec: FakeSingerSpec): FakeSinger;
  // debug.ts: isFakeSinger(search) → FakeSingerSpec | null, from ?debug=1&singer=baritone|tenor|silent
  //   baritone = { comfortable 48–62, full 43–66, speaking 50 }; tenor = { comfortable 52–67, full 48–70, speaking 55 }
  // Screens call `window.__scai?.singer?.cue(...)` at each step (a no-op outside debug mode).
  ```

- **Singing rules:**
  - `speak`: 50 ± 1.5 semitones, wandering at 3 Hz.
  - `siren`: hold 0.5 s at the start extreme, glide to the other extreme over `seconds − 1`, then hold 0.5 s (the same shape as `sirenAudio` in Task 3).
  - `sustain`:
    - inside comfortable → the target held for `seconds`;
    - inside full only → 1.0 s, then gain 0;
    - outside full → an octave below if that is inside full, else silence.
  - `rest` / `silent`: gain 0.
- When a fake singer is active, the mic is not opened (`startWithSource` replaces `start`).

- [x] **Step 1: Write the failing e2e test.** With `?debug=1&singer=baritone`:
  - `cue({ kind: "sustain", targetMidi: 55, seconds: 2 })` → engine frames are voiced with a median MIDI of 55 ± 0.2;
  - target 64 → voiced for about 1 s, then unvoiced;
  - target 70 → a median of 58 (an octave low, inside full).
- [x] **Step 2: Run it.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run it.** Expected: PASS.
- [x] **Step 5: Commit.** `git commit -m "Add a deterministic debug-only fake singer for e2e tests"`

---

### Task 7: Range test screen (J2)

**Files:**
- Create: `src/ui/screens/RangeTest.tsx`, `src/ui/range-flow.ts`
- Modify: `src/ui/App.tsx` (route `#/range`), `src/i18n/en.ts`
- Test: `tests/unit/ui/range-flow.test.ts`, `tests/e2e/range-test.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–6; `appSession`, `startEngineWithSavedMic`, `createToneGenerator`, `PitchLine` (`octaveFold: false`, `tolCents: 100`), `useRepo()` (`sessions.lastWarmupDoneAt`, `range.saveCompleted`).
- Produces:

  ```ts
  export type RangeFlowState =
    | { step: "locked" } | { step: "intro" } | { step: "speak" } | { step: "siren"; index: 0 | 1 | 2 | 3 }
    | { step: "sustain"; protocol: ProtocolStep } | { step: "cooldown" } | { step: "saving" } | { step: "error"; reason: "mic" | "db" };
  export function initialRangeState(lastWarmupEndIso: string | null, nowIso: string): RangeFlowState; // "locked" unless the warm-up ended ≤ 30 min ago
  ```

- **Flow:**
  - `locked` → "Warm up first" → `#/warmup/range`.
  - `intro`: what will happen (about 5 minutes), "Stop when it starts to feel like effort", and Start.
  - `speak` (5 s) → `speakingMidi` = rounded median voiced MIDI, clamped 40–60; if there is too little voice, use `profile.speakingMidi`, else 50.
  - `siren` ×4 (6 s each; on-screen arrow ↑ or ↓).
  - `sustain`: loop over `RangeProtocol`. For each step:
    - `tone.play(target, 1000)`, then a 3.5 s window with the pitch line;
    - `judgeSustain`, then `strainFlag` (median rms tracked over the session's sustains);
    - `record`.
    - A "That's enough" button is always shown → `learnerStop()`.
  - `cooldown`: offer W4 (H6); Skip.
  - `saving`: `analyseRange` over all stable notes (sirens plus sustains) → `guessVoiceType` → `range.saveCompleted` (attempts: one `kind: "range"` attempt per sustain, `exerciseId: "RANGE"`, with its note event scored 1 or 0) → `appSession.finish()` → `#/range/result`.
  - Leaving or reloading before `saving` writes nothing (ownership as in Week 2 Ruling 7).
  - Every step calls `window.__scai?.singer?.cue(...)`.
- **Copy** (`voice-coach` approves and may rewrite):
  - `rangeTitle` "Find your range"
  - `rangeLocked` "Voices like a warm-up before a range check. It takes about 3 minutes."
  - `rangeWarmUpFirst` "Warm up first"
  - `rangeIntro` "We'll find the notes that feel easy for you today: first a little speaking, then some sirens, then a few held notes. About 5 minutes."
  - `rangeEffort` "Stop when it starts to feel like effort."
  - `rangeSpeak` "Count from 1 to 5 out loud in your normal voice."
  - `rangeSirenUp` "Slide on 'oo' from low to high, like a siren."
  - `rangeSirenDown` "Now slide from high to low."
  - `rangeSustainListen` "Listen…"
  - `rangeSustainHold` "Hold that note gently."
  - `rangeEnough` "That's enough"
  - `rangeEaseOff` "Let's ease off the high notes for today."
  - `rangeEaseOffLow` "Let's leave the low notes there for today."
  - `rangeCooldown` "Nice work. A 30-second cool-down helps your voice recover."
  - `rangeSaving` "Working out your range…"

- [x] **Step 1: Write the failing unit tests** for `initialRangeState`: no warm-up → locked; 29 min ago → intro; 31 min ago → locked.
- [x] **Step 2: Write the failing e2e tests** (`?debug=1&fast=1`; fast shortens the speak, siren and window steps proportionally but keeps the 1.5 s hold):
  - `locked without a recent warm-up`: `#/range` shows `rangeLocked`; "Warm up first" → complete the warm-up → back on `#/range` at `intro`.
  - `baritone singer completes the test` (`singer=baritone`, with a warm-up done through the debug hook):
    - after Start, the flow reaches `#/range/result`;
    - the DB has one `range_result` with full 43–66 ± 1, comfortable 48–62 ± 1 and voice type `likely baritone`;
    - `note_stats` has rows for the sung notes;
    - the session is ended.
  - `learner stop ends a phase`: pressing "That's enough" during the upward sustains moves to the downward ones; pressing it again goes to cool-down.
  - `silent singer still gets a result` (`singer=silent`): it reaches the result with `full: null`, and the result copy asks for more singing next time (Task 8).
  - `reload mid-test writes nothing`: reload during sustains → no `range_result`, and `note_stats` has no rows.
- [x] **Step 3: Run the tests.** Expected: FAIL. **Step 4: Implement.** **Step 5: Run the tests.** Expected: PASS.
- [x] **Step 6: Voice-coach review** of all range copy and pacing (from e2e screenshots under `test-results/range/`). Apply its edits.
- [x] **Step 7: Commit.** `git commit -m "Add the guided range test with H2/H3/H5 safeguards"`

---

### Task 8: Range result, keyboard strip (M8) and Home entry

**Files:**
- Create: `src/ui/keyboard/layout.ts`, `src/ui/keyboard/KeyboardStrip.tsx`, `src/ui/screens/RangeResult.tsx`
- Modify: `src/ui/screens/Home.tsx`, `src/ui/App.tsx` (route `#/range/result`), `src/i18n/en.ts`, `README.md`, `CLAUDE.md`
- Test: `tests/unit/ui/keyboard-layout.test.ts`, `tests/e2e/range-result.spec.ts`

**Interfaces:**
- Consumes: `Repo.range.latest()`, `Repo.voiceModel.load()`, `learnedComfortable`, `hitProb`, `noteName`.
- Produces:

  ```ts
  export type KeyCell = { midi: number; x: number; width: number; black: boolean; label: string | null;  // label only on C's and range ends
                          band: "comfortable" | "full" | "none"; heat: number | null };              // heat = hitProb when α+β ≥ 6
  export function keyboardLayout(opts: { low: number; high: number; width: number; full: MidiRange | null;
    comfortable: MidiRange | null; stats?: ReadonlyMap<number, NoteStat> }): KeyCell[];
  // the visible span is full ± 2 semitones (clamped to 36–84), or 45–69 when there's no range
  export function KeyboardStrip(props: Parameters<typeof keyboardLayout>[0]): JSX.Element;  // SVG; comfortable = solid, full = light, heat = opacity
  ```

- **Result screen:**
  - a headline with the plain-word range ("Your comfortable notes today: C3 to D4");
  - the strip;
  - the voice-type line;
  - the required line "Your range grows with training. This is today's snapshot.";
  - an "Advanced" disclosure with the full range, MIDI numbers and end reasons;
  - "Go to practice" and "Back to home".
- **Home:**
  - with no range result: a card "Find your range (about 5 minutes)" → `#/range`;
  - with a result: "Your comfortable notes: X to Y" and "See my range" → `#/range/result`, plus "Redo the range test" → `#/range`.
- **Copy** (`voice-coach` approves):
  - `rangeResultTitle` "Your range today"
  - `rangeComfortableLine(a, b)` "Your comfortable notes today: {a} to {b}."
  - `rangeFullLine(a, b)` "You reached from {a} to {b}."
  - `voiceLikely(type)` "Your voice sounds most like a {type}."
  - `voiceBetween(a, b)` "Your voice sits between {a} and {b}."
  - `voiceNone` "We'll be able to guess your voice type after a bit more singing."
  - `rangeNeedMore` "We didn't catch enough held notes this time. That's fine: next time, try holding each note a little longer."
  - `rangeSnapshot` "Your range grows with training. This is today's snapshot."
  - `voiceTypeNames` { bass: "bass", baritone: "baritone", tenor: "tenor" }
  - `homeFindRange` "Find your range (about 5 minutes)"; `homeSeeRange` "See my range"; `homeRedoRange` "Redo the range test"

- [ ] **Step 1: Write the failing unit tests** for `keyboardLayout`:
  - full 43–66 → visible 41–68;
  - C labels at 48 and 60, plus the range ends;
  - black keys at the pitch classes 1, 3, 6, 8, 10;
  - bands match the ranges;
  - `heat` is null unless α + β ≥ 6.
- [ ] **Step 2: Write the failing e2e tests.**
  - `result after the baritone test`: after the Task 7 flow, the strip shows solid cells for 48–62 and light cells beyond them, plus the copy `voiceLikely("baritone")` and `rangeSnapshot`.
  - **thin data** (`singer=silent`): it shows `rangeNeedMore` and `voiceNone`, and no strip bands.
  - `home shows the range`: after a result, Home shows `rangeComfortableLine` and "See my range".
- [ ] **Step 3: Run the tests.** Expected: FAIL. **Step 4: Implement.** **Step 5: Run the full suite.** Lint, typecheck, Prettier, unit, accuracy (including the range fixtures) and e2e all pass, and the latency gate passes.
- [ ] **Step 6: Voice-coach review** of the result and Home copy. Apply its edits.
- [ ] **Step 7: Docs.** `README.md` "Use it" gets "Find your range". `CLAUDE.md` gets the `singer=` debug flag.
- [ ] **Step 8: Commit.** `git commit -m "Add the range result screen with the keyboard strip and Home entry"`

---

## Week-3 exit criteria (spec §13)

- [x] The range test on synthetic-singer fixtures yields the expected ranges and voice types (Task 3).
- [ ] J2 works end to end with the fake singer; nothing is written for an abandoned test (Tasks 7–8).
- [x] The voice model is seeded by the range test and decays lazily (Task 5).
- [ ] The Week 1 and Week 2 gates still pass (accuracy, latency, J1).
- [ ] **Owner check:** do a real range test on your laptop after a warm-up, and tell us whether the comfortable range and voice type feel right.

## Execution notes, track A (Tasks 1–2)

Where these notes and the task text above disagree, the notes record what was decided during execution.

### Rulings

1. **`#/warmup/range` before Task 7.** It navigates to `#/range` and hands over the running engine and the open session, as warm-up → baseline does. No placeholder screen was added, so until Task 7 the unknown hash renders Home with the mic still on. **Task 7 must adopt or end them.** Nothing in the UI links to `#/warmup/range` yet.
2. **A failed warm-up card save counts as a storage failure.** It shows `en.dbError`, not `warmupDone`, and `markWarmupDone` isn't called. Why: `lastWarmupDoneAt()` ignores sessions without W-card rows, so saying "done" would contradict the H2 gate.
3. **Fallback-mic copy** (approved by `voice-coach`):
   - `micFallbackNotice` no longer says "pick another one above";
   - `micFallbackPickAbove` (Mic check only) and `micFallbackLink` (Warm-up, Baseline, Free practice) are new.
   - On Baseline the link shows only before the singing starts, so leaving doesn't lose a test in progress.
4. **Task 2 e2e, a plan fix.** `tone-224hz.wav` is MIDI 57.31, so "band centre within 2 px of the voice line" can't hold (4.99 px). The test asserts that the band centre is within 2 px of MIDI 57's y, that the voice line is inside the band, and the band height (±`tolCents`).
5. **The lane holds its octave through pauses** (`voice-coach`, spec §3.5). This differs from "targetMidi if there are none": a band that jumps back an octave at every breath reads as "go up there".
   - The lane folds against the last voiced median held since Start.
   - The held value updates only when the 1 s window has ≥ 0.3 s of voice (§6.2 stable-note minimum), so a stray tail can't set it.
   - The written octave is used only before any voice.
   - `laneCentre` keeps its five cases, with an optional `heldMidi`.
6. **Latency.** The margin rule was triggered (27.98, 30.88, 27.98, 27.98, 30.88 in one batch). Per-trial timings are now in the probe report (`pipelineTrialsMs`). The `architect` ruled that track A is not a regression (interleaved A/B against main), and that the gate margin issue is on main since the Week 2 DB worker. See ADR-0002 Evidence, "Latency margin ruling, Week 3 track A". The limit is unchanged.

### Follow-ups

- **Latency spike (before Week 3 closes, per the ADR-0002 ruling):** A/B with the DB worker on but the waiting screens not drawn; the screens from an in-memory `Repo`; and DB start deferred past first paint.
- **Lane:** octave hysteresis near ±6 semitones (the lane and the per-frame readout can disagree there); a plain note beside the Target label that any octave counts (copy for `voice-coach`).
- `.claude/agents/voice-coach.md` still lists `src/ui/i18n/**`; it should be `src/i18n/**` (owner: agent config).
- Warm-up `dbFailed` after joining a session leaves the mic on; no automated banned-word test over `en`.
- `tests/accuracy/synthetic.test.ts`: its 120 s `beforeAll` times out in slow containers (the matrix takes about 200 s here, 66 s on the owner's machine).
