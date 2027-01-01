# ADR-0003: Range test, range analysis and voice type (Week 3)

- **Status:** Accepted
- **Date:** 2027-01-01 (amended 2027-01-01: D2 segmentation rewritten in `49e7959` and `a869784`, D7 implemented in `77d6026`; Task 4 protocol, H5 window signals and R3 amendment in `7c392eb`, `4169a28`, `d8ef43d`; final-review fix wave `b8c7f4c`..`014f6f3`: gap bridging, R7 amended, `voiceTypeFor`, caller contracts, D9 ruling on 10 dB cells; Week 3C, Tasks 6–8: D10 voice-model events from the range test, D11 no heat on the range result)
- **Spec:** §6.2 (range, voice type, learned voice fit), §3.5 (H2, H3, H5, H6, H9), §2.1 (persona), §8.1 (`range_result`, `note_stats`), §4.1 M8 and M11 (D11)
- **Plan:** `docs/superpowers/plans/2027-01-01-week-3-range-and-voice-model.md`, Tasks 3–5 (D10 and D11: Tasks 7–8 and their execution notes)

## Context

Week 3 builds the Must-have range test (M7), its result screen (M8) and the start of the learned voice model (S8). Spec §6.2 describes the analysis, but building it against synthetic singers showed three things:

- **§6.2 wants at least 2 successful sustains per semitone** for the comfortable range. That doubles the sustain phase. A beginner would sing for about 10 minutes at the edge of his range, which conflicts with the spirit of H3 ("never push the top") and D12 (about 15 min a day in total).
- **§6.2's overlap score can't separate the male bands.** Each band is 25 semitones wide and they overlap heavily. A typical beginner's comfortable range of about 14 semitones gets the same score for every band (worked example below), so the "likely" rule almost never fires.
- **Details the spec leaves open:** the protocol's stepping, the target tolerance for a sustain, whether octave answers count, how "seen in only one run" is tested, and which extra columns the result needs.

This ADR records the protocol and analysis as built in Tasks 3 and 4 (`src/domain/range/`), the H5 strain signals, the two deviations from §6.2, the schema additions that Task 5 makes, and the fixture evidence. Controller rulings are cited by their working IDs (R1–R7).

## Decision

### D1: Test protocol

H2 gates the whole test: it is locked unless a warm-up ended in the last 30 minutes. The test then runs in three parts.

1. **Speaking probe.** "Count from 1 to 5 out loud in your normal voice", with a 5 s capture.
   - `speakingMidi` = the rounded median voiced MIDI, clamped to 40–60. With too little voice it falls back to `profile.speakingMidi`, else 50.
   - It anchors where the sustains start and the reference-tone octave (§6.2 step 4). Speech frames don't feed the full range.
2. **Sirens.** Two low→high, then two high→low, on "oo", each in a 6 s window. Each siren pass is its own *run*.
3. **Sustains.** Steps of 1 semitone, starting from `speakingMidi`:
   - **up first:** from `speakingMidi` itself to at most `speakingMidi + 18` (`maxUp`);
   - **then down:** from `speakingMidi − 1` to at most `speakingMidi − 15` (`maxDown`).
   - The speaking note itself is sung, so the comfortable span isn't broken in the middle.
   - **Each step:** a 1000 ms reference tone at the target itself, in the learner's octave, then a 3.5 s window to hold the note. Each attempt is its own run.
   - **Retries:** a failure is retried once.
   - **A phase ends (H3)** after 2 failed attempts at the same note, when the strain proxy fires (H5), when the learner taps "That's enough" (always visible during sirens and sustains), or at the step limit.
   - **H5 strain proxy** (Task 4, D2a): it only ends a phase and never pushes.
   - **Stale results:** `record()` ignores a result for any target other than the current step's. This covers a window that was still finishing when the learner tapped "That's enough", so it can't count against the first note of the next phase.
   - **Input validation:** `createRangeProtocol` throws `RangeError` for a non-integer `speakingMidi` (NaN included) and for a negative or non-integer `maxUp` / `maxDown` (NaN and Infinity included). 0 is allowed.
   - **Caller contracts** (JSDoc; the screen in Task 7 must keep them):
     - `runId` is unique per attempt, retries included (and per siren pass for `stableNotes`), because full-range support (D3) relies on it;
     - `judgeSustain`'s `windowStart` is in engine-frame time (`EngineFrame.t`, the audio clock), not wall-clock time;
     - build the H5 context with `strainContextFor(step, result, previous)` in `strain.ts`. It returns `phaseExtremeMidi = step.targetMidi`, `sessionMedianRmsDb = medianRmsDb(previous)`, and `consecutiveFailsAtNote = result.success ? 0 : step.attempt`.

After the test the app recommends the W4 cool-down (H6). Nothing in the analysis uses loudness to reward the learner (H9). `meanRmsDb` feeds only the strain proxy.

The stepping lives in `createRangeProtocol` (`src/domain/range/protocol.ts`, Task 4). The fixture test steps with `createRangeProtocol`, and `strained` comes from `strainFlag` with the session median from `medianRmsDb`. The inline simulation of Task 3 (R1) is gone.

**Constants approved.** The `voice-coach` approved all the protocol constants (Task 4 Step 5). Notes carried to Task 7 (screens):
- no step counter or progress bar during the sustains;
- the siren copy says "as high as feels easy";
- consider an unscored practice hold at `speakingMidi` before the first scored step;
- "That's enough" in the down phase finishes the test and saves the result;
- re-check σ ≤ 30 on the owner's first real range test.

### D2: Stable notes and sustain judging

- **Stable note** (§6.2 step 1), in `stableNotes`: a run of consecutive voiced frames lasting at least 300 ms that stays within ±50 cents of its own median.
  - **Segmentation: longest valid window first** (`segments` in `stable.ts`, commit `a869784`).
    - **Voiced stretches** are split at gaps of **more than 4** unvoiced frames (`MAX_GAP_FRAMES = 4`, commit `b8c7f4c`). A gap of up to 4 frames (4 hops of 128 samples: about 11 ms at 48 kHz, 11.6 ms at 44.1 kHz) is bridged inside the stretch. No window crosses a longer gap.
    - Unvoiced frames never enter the median, the spread check, the validity check or σ. A window's length is still measured by time (last voiced t − first voiced t), so a bridged gap counts towards duration.
    - Within a stretch, take the **longest** valid window: every frame within ±50 cents of **that window's own** median, lasting at least 300 ms. Ties go to the earliest start.
    - Then recurse on the frames left and right of it. The output stays in time order.
    - **Pruning:** a window's spread (max − min) can't exceed 100 cents, and a start is abandoned once it can't beat the best window found so far.
    - A fast-check property compares the result with a brute-force oracle.
  - **History.** The first version (`d1be058`) grew runs greedily against a running median, which split on-target 5.5 Hz vibrato of ±37 cents or more. The second (`49e7959`) took the earliest valid start, which cut a real hold short after an onset scoop. In a 720-case scoop-then-hold sweep, 293 cases had a valid window of at least 1.5 s but a shorter `heldSec`. The longest-first search gives 0, matching an exhaustive search. §6.2 says "its median", which is the whole run's.
  - **Gap bridging (deviation from §6.2's literal "run of voiced frames").** The engine's median-3 bridges only a single unvoiced frame. Gaps of about 11 ms are detector dropouts, not the singer stopping, and a singer can't meaningfully stop and restart within 11 ms. Without bridging, 2-frame dropouts split held notes into two short runs and on-target holds failed.
    - **Evidence** (baritone-ish, 48 kHz, targets 48 / 55 / 62, 15 seeds): comfortable holds failing at 10 dB went from **12/45 before to 0/45 after**. It was 0/45 at 15 and 20 dB after too; at 6 dB all 45 fail (information only, no gate).
    - **Shared logic:** `windowSignals` (D2a) uses the same bridging. A gap of ≤ 4 frames doesn't restart the onset stretch, and a bridged gap's time counts towards the 0.3 s minimum for σ.
    - **Cost if wrong:** two phrases about 10 ms apart merge. That is harmless, because they must still fit within ±50 cents of one median.
    - The brute-force oracle in the property test uses the same definition.
  - **Median convention.** The median is the middle element (the lower middle one for an even count), not the mean of the two middle values. With an averaged median, a run split half and half between two notes 80 cents apart sits 40 cents from both and would count as one note. With the middle element it is still two notes, so a real note change splits as it should (the 80-cent-jump unit tests pass unchanged).
  - **Cost.** Real sustains and glides take under 22 ms. The worst case, on contrived signals, is **60 ms for a 3.5 s window and 190 ms for a 6 s siren**. This is pure domain code run once per window after the window closes, never per frame or in the audio path. Callers must keep it that way; at these costs it doesn't need a worker.
  - `sdCents` is the population σ of the run's frames.
- **Sustain judging** (R3), in `judgeSustain`: the **longest** stable run inside the 3.5 s window is judged. A **success** needs all three of:
  - held ≥ 1.5 s;
  - σ ≤ 30 cents;
  - median within **±100 cents of the target, not octave-folded** (D5).

  `heldSec`, `stableMidi` and `sdCents` describe that stable run. With no run, `heldSec` is 0 and the other two are null. `sdCents` (the stable-run σ) is used **only for success**.

### D2a: H5 strain signals are window-level (R3 amended)

**Finding.** The first review of Task 4 found H5 inert end to end:
- σ came from the stable run, which can't exceed about 35 cents by construction (every frame is within ±50 cents of its median), so "σ > 40" could never hold;
- the "≥ 3 consecutive fails" branch is unreachable, because the protocol ends a phase after 2.

**Ruling** (controller, amending R3). `judgeSustain` also reports two window-level strain signals, with or without a stable note:
- **Onset.** The onset is the start of the first voiced stretch lasting at least 50 ms, so earlier blips are ignored. Both signals cover the window's voiced frames from **200 ms after the onset**, leaving out the scoop in. With no such stretch, both are null.
- **`meanRmsDb`:** the mean rms (dB) over those frames. It is untrimmed, and null if no frames remain.
- **`windowSdCents`:** the root mean square deviation about the frames' median (lower middle element, as in D2) after dropping the largest **floor(5% · n)** squared deviations. It is null under 0.3 s of frames.
  - The trim means an octave misread of about 21 ms, or a release droop, doesn't flag.
  - Long scoops and late corrections are not exempted by rule, but the trim changes how they score (see Known limits).

**`strainFlag`** (`src/domain/range/strain.ts`) uses `windowSdCents`. It fires within the 3 semitones at the phase's extreme when `meanRmsDb ≥ session median + 6 dB` **and** `windowSdCents > 40`, or after ≥ 3 consecutive fails at the note (a backstop).

**Session median** (`medianRmsDb`, voice-coach ruling):
- it covers **earlier sustains only**, from both phases;
- it never includes the current sustain, because that would make the proxy less sensitive;
- it never includes sirens;
- silent sustains are skipped, and it is null when none remain.

### D3: Full range

**Full range** = [min, max] of the *supported* stable-note medians, each end rounded to a whole semitone (R2; `MidiRange` is whole semitones, inclusive).

- **Support.** §6.2 says "ignore any value seen in only one run unless it is repeated". We read that strictly: a median counts only if another stable note **from a different run** lies within **1 semitone** of it.
- **Runs.** A run is one siren pass or one sustain attempt.

So a one-off spike in a single siren can't set an extreme. A retry at the same note, a neighbouring step or a siren can each provide support.

### D4: Comfortable range (deviation from §6.2)

**Rule as built.** The comfortable range is the widest contiguous span of semitones in which **every semitone has at least one successful, unstrained sustain**. Semitones are the rounded target MIDI. If two spans tie, the lower one wins. The result carries `comfortableSource: "sustains"`.

**Deviation.** §6.2 asks for at least 2 successful sustains per semitone. The protocol sings each note once, or twice after a failure, to keep the test at about 5 minutes and the time at the edges short (H3). The second piece of evidence comes from the **S8 voice model over later sessions**:

- the range test seeds the per-semitone Beta prior: comfortable α = 3, β = 1; full minus comfortable α = 1, β = 2; outside α = 0.5, β = 3;
- every scored note event of at least 250 ms then updates it;
- the *learned* comfortable range (posterior mean ≥ 0.70 and α + β ≥ 6) replaces the test's value note by note as evidence builds up.

A single lucky sustain therefore only affects the prior. It is not a lasting claim.

**Fallback when sustain data is thin.** This applies when fewer than 3 distinct semitones have a successful, unstrained sustain.

- If there is no full range, comfortable is null and `comfortableSource` is null.
- If the full range is narrower than 7 semitones (`high − low < 7`), comfortable = full.
- Otherwise comfortable = full shrunk by 3 semitones at each end (§6.2).
- In both non-null cases `comfortableSource` is `"fallback"`.
- **Example:** full 40–52 gives 43–49. A full range of width 7 gives a comfortable range 1 semitone wide. The voice-type rule then claims nothing (D6), which is the intended outcome on thin data.

### D5: Non-folded ±100-cent sustain tolerance

The baseline's pitch match (P1) folds octaves, because the learner is "hearing the note" and an octave answer is a real match (§2.1 coach's notes). **The range test does not fold**, because range needs the real octave: a baritone who answers a G4 target with G3 has not sung G4.

- **Tolerance:** ±100 cents around the target. It is wide on purpose: a beginner's held note counts if it lands within a semitone, because stability (σ ≤ 30) and duration (1.5 s) carry the "comfortable" meaning. §6.2 gives no target tolerance; this value is ours.
- **Octave-low answers** are common for male beginners and are handled gently:
  - the step is a **miss** at the target, so two of them end the phase under H3's normal rule, with no special copy and no scolding;
  - their stable notes still go into the stable-note list. When supported (for example by the retry at the same step), they **widen the full range** at their real pitch.
  - Tests: `octave-low sustain is a miss but widens full range` (unit), `octave-low answers from two attempts widen full` (unit), and the octave-low cases in `tests/accuracy/range-fixtures.test.ts` (target 70 answered at 58, through the real pitch path at 48 and 44.1 kHz).
- **Voice model:** octave-folded events (the baseline's P1) do not update it.

### D6: Voice type (deviation from §6.2)

**Male bands only for the MVP.** The app is for one male user (§0 D1, §2.1). Female bands are out of scope until the project has other users.

| Type | Band | MIDI | Centre |
| --- | --- | --- | --- |
| Bass | E2–E4 | 40–64 | 52 |
| Baritone | A2–A4 | 45–69 | 57 |
| Tenor | C3–C5 | 48–72 | 60 |

**Rule as built** (`guessVoiceType`):

- take the comfortable midpoint `m = (low + high) / 2` and its distance to each band centre;
- **"likely X"** when the nearest centre is at least **1.0 semitone** closer than the second nearest;
- otherwise **"between X and Y"**, the two nearest with the nearest first (exact ties keep the order bass, baritone, tenor);
- **no type** when the comfortable range is null or narrower than 5 semitones (`high − low < 5`).

With these centres, "likely bass" covers m ≤ 54, "likely baritone" 55 ≤ m ≤ 58 and "likely tenor" m ≥ 59. Midpoints strictly between 54 and 55, or between 58 and 59, give "between".

**Why not §6.2's overlap score.** §6.2 uses |comfortable ∩ band| / |comfortable ∪ band| and says "likely" when the top score is above 0.6 and leads by more than 0.15. Counting inclusive semitones, a comfortable range of 48–62 (15 semitones) gives:

| Band | ∩ | ∪ | Score |
| --- | --- | --- | --- |
| Bass 40–64 | 48–62 = 15 | 40–64 = 25 | 0.60 |
| Baritone 45–69 | 48–62 = 15 | 45–69 = 25 | 0.60 |
| Tenor 48–72 | 48–62 = 15 | 48–72 = 25 | 0.60 |

A 15-semitone range inside all three bands always scores 15/25, so the overlap score can't tell them apart. It fails the threshold (not above 0.6) and the margin (0 leads). The nearest-centre rule gives 48–62 distances of 3 / 2 / 5, so "likely baritone".

**Thin data claims no type** (plan Review Focus 5). Callers use `voiceTypeFor(analysis)`, not `guessVoiceType` directly. It returns `{ kind: "none", distances: null }` unless `comfortableSource === "sustains"`. A fallback comfortable range is a guess shrunk from the full range, so it never yields a voice type.

**Use.** The voice type is used only for labels and reference-tone octaves, **never to gate content** (§6.2 coach's note). The copy "Your range grows with training. This is today's snapshot." appears next to it.

### D7: Comfortable is not clamped to full; full is widened to include it (ruling)

In the first Task 3 build (`d1be058`), comfortable from sustains could extend past full, or exist while full was null. This happened through rounding (a success at target 62 with median 61.4 gives full high 61 and comfortable high 62), or when the caller has no supported stable notes.

**Options:**

- (a) leave it as is;
- (b) clamp comfortable to full, which throws away success evidence;
- (c) widen full to the hull of full and comfortable.

**Ruling: (c).** A success is the strongest evidence the test collects: 1.5 s held, σ ≤ 30 cents, within a semitone of the target. So a successfully sustained semitone is by definition reachable. Downstream code needs the invariant **comfortable ⊆ full whenever comfortable is non-null**:

- `priorFor` partitions notes into comfortable, full minus comfortable, and outside;
- the keyboard strip draws comfortable inside full.

**Implemented** in `77d6026` (`src/domain/range/analyse.ts`). In the sustains branch, `full = full === null ? comfortable : { low: min(full.low, comfortable.low), high: max(full.high, comfortable.high) }`. The fallback branch is unchanged, because it already satisfies the invariant.

Tests (`tests/unit/range/analyse.test.ts`):
- 3 or more successes with no supported stable notes → full equals comfortable (48–52);
- a success at 63 with `stableMidi` 62.4, with stable notes topping out at 62 → comfortable 48–63 and full widened to 43–63;
- the low end widens too (full 50–66, successes 48–55 → full 48–66);
- a fast-check property (500 runs, random stable notes and sustains): whenever comfortable is present, full is non-null and contains it; whenever comfortable is null, the source is null.

The fixture results don't change, because comfortable already sits inside full there.

**Note for every property test in the repo:** fast-check 5's `fc.assert` returns a `Promise`. Without `await`, a failing property surfaces only as an unhandled rejection and the test reports **passed**. This was seen against the pre-D7 code. Property tests must be `async` and `await fc.assert(...)`. `fast-check` 5.0.1 is MIT, and so is its only dependency, `pure-rand`.

### D8: Schema additions in migration `0002_voice_model` (Task 5)

- **`range_result.voice_type_json TEXT`:** the full `VoiceTypeGuess`, including the distances. The existing §8.1 columns keep a summary:
  - `voice_type` holds `"baritone"`, `"baritone|tenor"` or null;
  - `voice_type_confidence` holds `"likely"`, `"between"` or `"none"`.
- **`range_result.comfortable_source TEXT`** (R5): `"sustains"`, `"fallback"` or null. With it, `Repo` `latest()` can return a complete `RangeAnalysis`, and the result screen can ask for more singing next time when the value came from the fallback.
- **Settings key `voiceModelDecayedAt`** (R4), as data rather than DDL:
  - it is inserted with `INSERT OR IGNORE`, with the value `json_quote(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
  - decay is applied by one shared helper, `decayIfDue(conn, nowIso)`, in `src/db/repo.ts`. It applies ×0.97 per **whole** week since that timestamp, then advances the stamp by `weeks × 7 d`, which keeps the remainder;
  - a missing or unreadable key is set to now with no decay, so the migration is idempotent within a week;
  - a **future-dated stamp** (for example, a clock that went backwards) is clamped to now, with no decay. Otherwise it would stall decay.
- **R7 amended (decay inside the save).** `voiceModel.load()` runs `decayIfDue` in its own transaction.
  - `range.saveCompleted` runs `decayIfDue` **inside its transaction, before `applyEvents`**, so fresh evidence is never decayed as if it were old.
  - The original R7 applied events to undecayed rows, and the next `load()` then decayed the fresh events by the whole gap.
  - `SaveRangeInput` takes an optional `nowIso`, which sets `created_at`, `last_seen` and the decay time (default: the clock).
  - The save also rejects attempts whose `sessionId` differs from the input's, and `applyEvents` skips events with a non-finite `targetMidi` or `durMs`.
  - If the save fails, the decay rolls back with it.
- **Atomicity:** the range result, its attempts, note events and `note_stats` updates are written in one transaction, and only when the test completes. An abandoned test writes nothing (Task 5).

### D9: Fixture cells at 10 dB (ruling)

**Finding.** The final-review fix wave added 10 dB pink-noise cells (2 singers × 48 / 44.1 kHz) with the plan's gates. In all four cells, comfortable (exact), source `"sustains"`, the expected likely type and 0 strained pass. Full range misses: baritone **47–66** (truth 43–66), tenor **51–68** (truth 48–70). The cause is a detector voicing limit at low f0 in pink noise, not the stretch logic (Known limits).

**Options:**
- (a) leave the 10 dB cells out;
- (b) gate them for what the analysis can honestly deliver at 10 dB.

**Ruling: (b).** They are a **separate condition set** (for example `CONDITIONS_10DB`); the plan's `CONDITIONS` (clean, 20 dB) and its gates stay exactly as they are. The plan's exit criterion names only clean and 20 dB, so this adds coverage and widens no gate. Each 10 dB cell asserts:
1. comfortable within ±1 semitone of the singer's truth at both ends;
2. `comfortableSource === "sustains"`;
3. `voiceTypeFor(analysis)` is the expected `likely` type;
4. 0 strained sustains;
5. full is non-null and **never wider than the truth**: `full.low ≥ truth.full.low − 1` and `full.high ≤ truth.full.high + 1`. The ±1 is the same rounding allowance as the main gate, applied on the outside only. This catches phantom low or high notes from noise, the failure that would mislead the learner;
6. a **regression guard, not an acceptance gate**, at the measured values: `full.low ≤ truth.full.low + 4` and `full.high ≥ truth.full.high − 2`. This pins today's shortfall (baritone low +4; tenor low +3, high −2) so it can't get worse unnoticed. Tighten it if the detector improves; never loosen it without a new ruling.

A narrower full range at 10 dB is the safe direction. It under-claims what the learner reached, and the voice model's priors simply start more conservatively outside comfortable.

### D10: Which range-test attempts update the voice model (amendment, Week 3C)

Task 5 seeds S8 from the range test: `saveCompleted` applies the test's note events to `note_stats` (seeded by its priors). Task 7 planned one note event per sustain, scored 1 or 0. Building the screen showed that this lets silence, a hesitant first try and the strain proxy move the model. The rules as built (`sustainRecord` and `saveAttempts` in `src/ui/range-flow.ts`, unit-tested):

- **Every attempt keeps its row** (`kind: "range"`, `exerciseId: "RANGE"`), with `hit_rate` and params (phase, attempt, strained). The rules below filter only the **note events**. The protocol's stepping and its two-miss stop (D1) are unchanged: a filtered attempt still counts as a miss there.
- **Silent attempts give no event** (`voice-coach` Task 7 E15). "Silent" means under 0.3 s of voiced frames after the onset (`windowSdCents === null`, the §6.2 stable-note minimum; a cough or click doesn't count as voice). Silence is evidence about nerves, the mic or reading time, not about the note. A shy learner goes quiet on the first notes, at `speakingMidi` and just below, which are the centre of his comfortable range; counting them as misses would pull his easiest notes out of the learned range and steer early practice away from them, against the 70–85% success target (§3.1).
- **One event per semitone per test, from the last voiced attempt** (E16). A successful retry gives one hit; two voiced misses give one miss; silent then voiced uses the voiced one. The test samples each note once (D1); the retry is a second chance, not a second sample, so a slow start doesn't mark a comfortable note as shaky. Up and down targets never overlap, so keying on the semitone is safe.
- **Strained notes give no event** (qa M-6, `voice-coach` ruling). If any attempt at a semitone is strain-flagged in this test, that semitone gets no event, hit or miss. A strained hit adds α at the top of the range, which can raise the learned comfortable top and with it the stretch ceiling (top + 2, §0 D10), so the strain proxy would push. H5 says it only backs off, and hard rule 5 requires that in code. The proxy errs toward false positives, so a miss would be wrong too: "no evidence" is the honest reading.
- **Not octave-folded** (D5, unchanged).

This refines §6.2's S8 update rule ("each scored note event … adds a hit or a miss") for the range test only: the test's job is to seed the model with honest evidence. Exercise and song events (Week 4 on) follow §6.2 as written unless a later ADR says otherwise. The rules don't change the range analysis: `analyseRange` still receives the stable notes of every judged attempt, strained ones included (a silent attempt has none).

### D11: No per-note heat on the range result screen yet (deviation from §4.1 M8; amendment, Week 3C)

**Spec.** §4.1 M8: the keyboard strip shows full range (light), comfortable range (solid), "and the per-note accuracy heatmap once data exists". Task 8 built heat into the strip (`keyboardLayout` gives a `heat` value once α + β ≥ 6, drawn as opacity).

**Decision** (`voice-coach` Task 8 E14, accepted by the controller and the final review). `RangeResult` doesn't pass `stats` to `KeyboardStrip` and doesn't call `voiceModel.load`. No other screen renders the strip in Week 3, so the heatmap isn't shown anywhere yet. The heat support in `keyboardLayout` and its unit tests stay.

**Why:**
- The result screen is framed as "today's snapshot", but heat comes from the voice model across sessions. Two sources under one caption would mislead.
- Opacity is an unlabelled encoding. A paler key reads as "weaker note", and a faded solid key is hard to tell from a light "Also reached" key.
- After later practice a key could visibly fade, a visible demotion (§3.3 "never demote visibly").
- After a single test α + β rarely reaches 6, so nothing visible is lost today; this only stops heat appearing silently later.

**What brings it back.** The progress view (M11 / J6, Week 4 per §13) shows the per-note map with its own legend and wording, as J6 describes: solid notes "solid", lower ones "getting there"; never a fade without a label. `voice-coach` reviews the legend and the encoding. The Task 8 qa notes on heat (unmeasured keys look stronger than measured ones, translucent black keys, no test of the opacity mapping) are inputs to that design. M8 is met in full when that lands; the range result may then link to it, but doesn't draw heat itself unless a new ruling says so.

**Alternatives considered:** heat on the result with a legend (rejected for now: it still mixes today's snapshot with the cross-session model on one screen); drop heat from the strip entirely (rejected: M8 and M11 want it, and the layout code is tested).

## Alternatives considered

- **Two sustains per semitone, as in §6.2:** rejected. It doubles the sustain phase to about 10 minutes, with the extra time at the edges, against H3 and D12. S8 supplies the repeated evidence over real practice instead.
- **Overlap score with re-tuned thresholds:** rejected. Any range that sits inside all three bands scores the same for each, so no threshold can separate them.
- **Narrower, non-overlapping bands:** rejected. The §6.2 bands are the usual textbook ranges. Inventing tighter ones would claim precision we don't have.
- **Octave-folded sustain tolerance:** rejected for range (D5). It stays in use for the baseline's pitch match.
- **Tighter target tolerance (±50 cents):** rejected for a beginner test. σ and duration already require control, and ±50 would turn near-misses into "uncomfortable" notes.
- **Greedy, running-median segmentation** (`d1be058`): replaced (D2). It split on-target vibrato of ±37 cents or more.
- **Earliest-start window search** (`49e7959`): replaced by longest-first (`a869784`, D2). It cut holds short after an onset scoop.
- **Averaged median for even counts:** rejected (D2). It merges two notes 80 cents apart into one.
- **Strict "run of voiced frames" with no gap tolerance:** replaced by bridging of ≤ 4 frames (D2). It failed 12/45 comfortable holds at 10 dB.
- **Wider gap bridging (to rescue the 10 dB siren ends):** rejected. The low-end gaps reach 37 frames (about 100 ms), which is real missing data, not a dropout.
- **Leaving the 10 dB cells out entirely:** rejected (D9). It would leave comfortable, voice type and strain untested in noise.
- **Smoothed-contour segmentation:** not needed after the longest-first search and gap bridging.

## Consequences

- **Invariant for consumers:** whenever `comfortable` is non-null, `full` is non-null and contains it (D7). Tasks 5 and 6 (`priorFor`, the keyboard strip) may rely on it.
- **Spec corrections for its next revision** (§6.2):
  - comfortable range: one success per semitone, with repeated evidence from S8;
  - the voice-type rule is the nearest band centre with a 1.0-semitone margin;
  - the ±100-cent, non-folded sustain tolerance;
  - the support rule is "another run within 1 semitone";
  - a stable note bridges unvoiced gaps of up to 4 frames (D2);
  - the fallback width rule (below 7 → full);
  - §8.1 `range_result` gains `voice_type_json` and `comfortable_source`.
  - S8 seeding from the range test skips silent and strained attempts and takes one event per semitone (D10);
  - §4.1 M8's heatmap is shown in the progress view (M11), not on the range result (D11).
- **"Between" is rare** (two 1-semitone bands of midpoints). The hedge lives in the copy instead: always "likely", and always the snapshot line.
- **The baritone fixture sits on the boundary.** 48–62 gives a margin of exactly 1.0. A comfortable result of 47–62 gives "between bass and baritone" (unit-tested). The fixture gate still passes because the measured ranges are exact, but a ±1 semitone change in comfortable can flip the label between "likely" and "between". That is acceptable, since both are honest, hedged wordings.
- **Test length:** the stepping is bounded at 19 up and 15 down steps plus retries. In practice H3 ends each phase well before the limits.

### Known limits

- **Wide vibrato.** Since `49e7959` (and still with `a869784`) there is no segmentation artefact below the §6.2 definition itself. The unit tests use 5.5 Hz vibrato at start phases 0–6 rad:
  - ±30, ±40 and ±48 cents each give one stable note lasting more than 2.4 s, with its median within 15 cents of the centre;
  - ±40 cents on target is a sustain **success** (σ 27–30 cents);
  - ±48 cents gives a stable note but σ ≈ 34 cents, so the sustain is a **miss** by the σ gate. It still counts as full-range evidence.
  - The remaining limits are the spec's own. Vibrato wider than ±50 cents can't form a stable note at all (every frame must be within ±50 cents of the median). A sine vibrato wider than about ±42 cents has σ above 30 cents and can't be a sustain success.
  - Whether real beginner vibrato gets near these limits is a question for `qa` with real recordings. Few beginners have vibrato this wide; a wide, slow wobble is more likely.
- **Dropouts longer than 4 frames still split a run** (D2). Since `b8c7f4c` a 2 s hold with a 5-frame gap is a miss; 0/45 holds failed at 10 dB in the seeded sweep. `MAX_GAP_FRAMES` counts engine frames, so the bridged time is about 11 ms at 48 kHz and 11.6 ms at 44.1 kHz. Check on real recordings.
- **Full range under-reads in heavy low-frequency noise (10 dB pink).** The siren's 0.5 s hold at the low extreme is mostly unvoiced:
  - baritone at MIDI 43 (48 kHz, seeds 1–4): only **21–55 of 189** frames voiced, with gaps of **6–37 frames**;
  - tenor at MIDI 48: **92–126 of 187** voiced, with gaps up to **15 frames**;
  - where frames are voiced the pitch is correct (0 frames more than 50 cents off).
  - So the sirens yield stable notes only away from the low end. Full range reads **47–66 instead of 43–66** (baritone, low end 4 short) and **51–68 instead of 48–70** (tenor, 3 short at the low end and 2 at the top), at both 48 and 44.1 kHz.
  - Comfortable, voice type and strain are unaffected, because they come from sustains.
  - The direction is safe: it under-claims, never over-claims. D9 gates it as "never wider than the truth", plus a regression guard.
  - Candidate fix, decided on real recordings: review the clarity gate for low notes in noise (ADR-0002 Known limits has the same candidate, clarity 0.80 in low mode plus the sr/60 lag cap). Don't bridge wider gaps.
- **The synthetic singer is idealised.**
  - Comfortable notes always succeed on the first try, and notes outside comfortable always fail twice. Retry-then-succeed is covered only by unit tests.
  - It never triggers the strain proxy (0 strained in every cell), so H5 is covered by unit tests only. Those include loud, wobbly synthetic audio through the real `PitchAnalyzer` and `PitchEngine`.
  - There are no octave-low answers inside the stepping, because those targets are never reached before the two-fail stop. They are covered by the separate octave-low fixture cases.
  - The timing is fixed: 0.3 s reaction, 0.3 s lead-in and tail around each siren, ±20-cent vibrato at 5.5 Hz, "oo" timbre.
  - Exact results on fixtures do not show accuracy on a real voice. The owner's first real range test is the real check.
- **`speakingMidi` clamp (watch item, `voice-coach`).** The probe clamps to 40–60, and 60 (C4) is high for a male speaking voice, so a probe octave error could start the sustains at C4. The two-miss stop keeps it safe. If qa's accuracy runs show probe octave errors, consider 40–57 or an absolute sustain ceiling at the tenor band top (72).
- **A silent probe stores 50 as `profile.speaking_midi`** when there was no earlier value (qa M-4), so a default looks measured. Settle it before anything reads `speaking_midi` as measured (plan execution notes, Tasks 6–8).
- **Male bands only.** A user whose range sits above C3–C5 gets "likely tenor" at best. Acceptable for the single-user MVP (§0 D1).
- **Strain is a proxy** (§3.5 coach challenge): it can only end a phase early, never extend one.
- **H5 thresholds are unproven on real voices.**
  - The fixture singer's failing notes reach a window σ of 41.0–41.7 cents, just above 40. Only the +6 dB rule keeps them unflagged (their peak rise over the median is 2.1 / 1.3 dB).
  - So a beginner who fails a note a little louder than usual could be flagged. That errs toward backing off, as §3.5 intends, but both thresholds (+6 dB, 40 cents) need checking on real recordings.
  - **What the 5% trim does** (re-review). Here "flags" means window σ passes 40 cents; a flag also needs the +6 dB rise:
    - a 600 ms scoop from 3 semitones below gives window σ ≈ 21 cents and does **not** flag. "Long scoops still count" only means they aren't exempted by rule;
    - a late correction (starting 2 semitones low for 0.5 s) still flags, at σ ≈ 46 cents;
    - random jitter with sd 45 cents no longer flags: it trims to σ ≈ 38 cents;
    - a ±60-cent wobble flags, at σ ≈ 41.3 cents, just over the threshold.
  - The 5% trim scales with length, so on a short hold a release droop is trimmed less (about 75 ms of a 1.5 s window).
- **"Top 3 semitones" always holds live.** Targets only move outwards, so the phase extreme is always the current target, and H5 can end a phase at any step, even early in it. This errs toward backing off; the `voice-coach` was told.

## Evidence

### Fixtures (`npx vitest run tests/accuracy/range-fixtures.test.ts --silent=false`)

Setup:

- 2 singers × {48 kHz, 44.1 kHz} × {clean, 20 dB pink noise}: the plan's gated set. The 10 dB cells are gated separately under D9;
- 4 sirens, then stepping with `createRangeProtocol` and `strainFlag` (D1), each run through a fresh `PitchAnalyzer` and `createPitchEngine()`;
- noise at 20 dB SNR relative to each run's RMS including silences, seeded per run. `addNoise` scales the noise to the **whole clip's** RMS, silences included. The SNR over the voiced part is therefore better than labelled: about **0.5 dB** better for sirens and up to about **3.7 dB** better for failed sustains (the most silence). The "20 dB" cells are about 20.5–23.7 dB voiced SNR. This is mild compared with the 10 dB cells of ADR-0002's matrix, but it should be read as such;
- `strained` from `strainFlag`. The test asserts 0 strained in every cell. Every cell has 19 (baritone) or 20 (tenor) sustains, and both phases end by `two-fails`.

Gates: full ±1, comfortable ±1, source `"sustains"`, and the expected `likely` type.

Distances are |comfortable midpoint − band centre| in semitones, in the order bass / baritone / tenor.

| singer | rate | SNR | full expected / measured | comfortable expected / measured | comfortableSource | voice type (distances) |
|---|---|---|---|---|---|---|
| baritone-ish (speaking 50) | 48000 | clean | 43–66 / 43–66 | 48–62 / 48–62 | sustains | likely baritone (3/2/5) |
| baritone-ish | 48000 | 20 dB | 43–66 / 43–66 | 48–62 / 48–62 | sustains | likely baritone (3/2/5) |
| baritone-ish | 44100 | clean | 43–66 / 43–66 | 48–62 / 48–62 | sustains | likely baritone (3/2/5) |
| baritone-ish | 44100 | 20 dB | 43–66 / 43–66 | 48–62 / 48–62 | sustains | likely baritone (3/2/5) |
| tenor-ish (speaking 55) | 48000 | clean | 48–70 / 48–70 | 52–67 / 52–67 | sustains | likely tenor (7.5/2.5/0.5) |
| tenor-ish | 48000 | 20 dB | 48–70 / 48–70 | 52–67 / 52–67 | sustains | likely tenor (7.5/2.5/0.5) |
| tenor-ish | 44100 | clean | 48–70 / 48–70 | 52–67 / 52–67 | sustains | likely tenor (7.5/2.5/0.5) |
| tenor-ish | 44100 | 20 dB | 48–70 / 48–70 | 52–67 / 52–67 | sustains | likely tenor (7.5/2.5/0.5) |

Every cell is exact: 0 semitones of error at both ends of both ranges. The two octave-low cases (target 70, answered at 58, at 48 and 44.1 kHz) each give a miss with `stableMidi` rounding to 58 and a hold over 1.5 s.

The table was re-run after the Task 3 fix rounds (`49e7959`, `77d6026`, `a869784`) and after the Task 4 switch and its fix rounds (`7c392eb`, `4169a28`, `d8ef43d`). It is unchanged and exact in all 8 cells, with 0 strained.

**10 dB cells** (final-review fix wave, same singer; measured before D9's assertions were written):

| singer | rate | full truth / measured | comfortable truth / measured | source | voice type | sustains / strained |
|---|---|---|---|---|---|---|
| baritone-ish | 48000 | 43–66 / 47–66 | 48–62 / 48–62 | sustains | likely baritone (3/2/5) | 19 / 0 |
| baritone-ish | 44100 | 43–66 / 47–66 | 48–62 / 48–62 | sustains | likely baritone (3/2/5) | 19 / 0 |
| tenor-ish | 48000 | 48–70 / 51–68 | 52–67 / 52–67 | sustains | likely tenor (7.5/2.5/0.5) | 20 / 0 |
| tenor-ish | 44100 | 48–70 / 51–68 | 52–67 / 52–67 | sustains | likely tenor (7.5/2.5/0.5) | 20 / 0 |

Before gap bridging, the same cells gave comfortable 50–53 with no type (baritone, 48 kHz) and 48–54 "likely bass" (baritone, 44.1 kHz). Bridging fixed comfortable and the type; full range stays limited by voicing. The clean and 20 dB table above is unchanged after the fix wave.

### Suite after the final-review fix wave (`014f6f3`)

- `npm test`: 723/723 (612 at `d1be058`, 625 at `a869784`, 660 at `d8ef43d`, then Task 5 and the fix wave);
- lint, typecheck and Prettier: clean.
