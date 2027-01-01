# ADR-0002: Live pitch engine (as built in Week 1)

- **Status:** Accepted
- **Date:** 2026-12-31 (amended 2026-12-31: D9, F-2, review fixes, D10, D11, D12, D13; 2027-01-01: latency evidence and rulings, Week 3 track A and the Week 3C DB-worker spike)
- **Spec:** §6.1 (live engine parameters), §10.2 (latency budget), §10.5 (no allocation in the hot path), §11.1 (latency gate), §11.2 (accuracy validation)

## Context

Spec §6.1 sets out the live pitch engine: pitchy (MPM), a 1024 window with a 2048 low mode, a 256 hop, clarity and RMS gates, a 3-frame median and an octave-jump guard. Building it in Week 1 (Tasks 4–9) turned up four things:

- pitchy's `findPitch` allocates on every call, which breaks §10.5;
- the first synthetic accuracy run found dropouts on low notes with vibrato;
- the first latency run failed the CI gate (p95 pipeline ≤ 30 ms);
- some details the spec leaves open needed rulings.

This ADR records the engine as built, every deviation from the spec, and the evidence behind them. Rulings are cited by their working IDs (T4-1 …), which are summarised here; the working ledger itself is not part of the repo.

## Decision

### Parameters as built

| Parameter | Value | Where |
| --- | --- | --- |
| Window / hop | 1024 / **128** samples (spec: hop 256; see D7), at the device's native rate, no resampling | `src/audio/pitch-core.ts` |
| Low-mode window | **1536** (spec: 2048; see D5). The ring stays 2048. | `src/audio/pitch-core.ts` |
| Low-mode hysteresis | Enter after 3 consecutive qualifying frames below 110 Hz, once a full low window is buffered. Exit on the first qualifying frame above 130 Hz (D2, T9-2). | `src/audio/pitch-core.ts` |
| Voicing gates | `clarity ≥ 0.90`, `rms ≥ noiseFloor + 12 dB`, 60 ≤ hz ≤ 1100 (unchanged from spec). The floor the audio engine applies is capped at **−60 dBFS**, so the rms gate is never above −48 dBFS (D13). | `src/domain/pitch/engine.ts`, cap in `src/audio/engine.ts` |
| Jump guard (amended 2026-12-31, D10, D11) | Replaces the octave-only guard. A frame more than **3** semitones from the last accepted note is held until it has lasted **3** consistent frames (**8** for a 12 ± 1 semitone jump). After silence, a first frame within **5** semitones of the last sung note is shown at once; otherwise **2** consistent frames are needed, and the earlier of the two may be a **rising-edge** frame (clarity ≥ **0.80**, every other gate passed; D11). Silences longer than 8 frames reset the reference | `src/domain/pitch/engine.ts` |
| Smoothing | Median of the last 3 guard outputs on fractional MIDI (mean when only 2 are voiced), plus **onset pass-through**: a voiced frame after two unvoiced ones is shown as-is (D7) | `src/domain/pitch/engine.ts` |

### D1: Our own allocation-free MPM over pitchy's `Autocorrelator` (T4-1, T4-3, T9-3)

We use pitchy 4.1.0's allocation-free `Autocorrelator`. NSDF normalisation, key-maximum picking (k = 0.9) and parabolic refinement are our own port of pitchy's code, with every buffer preallocated.

- **Licence:** pitchy is **MIT**, checked against its `LICENSE` file and `package.json`. This corrects the spec's "permissive (ISC-style)". The MIT notice sits in the header of `pitch-core.ts` and in `THIRD_PARTY_NOTICES.md`.
- **Proof:** `tests/heap/pitch-core.heap.test.ts` (the `--expose-gc` project) asserts heap growth under 64 KB over 5,000 analyses.
  - It first runs an unmeasured warm-up round of the same size (T9-3), because JIT tier-up allocations are not steady-state per-frame allocations.
  - The test includes a negative control (raw `findPitch`) that must fail it. Injecting a per-call allocation was a one-off manual sensitivity check (it failed the gate, 323,568 bytes), not part of the test.
- **Fallback:** if accuracy ever regresses against pitchy, go back to pitchy and record the allocation cost.

### D2: Mode switching is clarity-gated; unvoiced tails keep low mode (T4-2, T6-3)

§6.1 says "tracked f0". We read that as qualifying frames only: clarity ≥ 0.90 and 60 ≤ hz ≤ 1100. A non-qualifying frame (null pitch, noise, the junk at a note's edge) resets the entry count and never exits low mode.

We reviewed the tail rule after Task 6 and kept it: it avoids a mode switch at every breath, and the exit costs at most one frame. At hop 128 the entry still needs 3 frames, which is now shorter in time (T9-2); the accuracy suite is the check.

### D3: Two reused frame objects (T4-4)

The analyser reuses one voiced and one unvoiced frame object. A single object whose `hz` can be null makes V8 box every double. The public `PitchFrame` type and the "copy to keep" contract are unchanged.

### D4: `blockStartTime: number` kept (T4-5)

`process(input, blockStartTime, onFrame)` keeps the signature the plan specified, and the worklet passes `currentTime`.

- **Known limit:** boxing at the call site still allocates about 6 KB/s (measured by the implementer).
- **Test gap:** the heap test feeds HOP-sized (128-sample) blocks with integer times, not a double `currentTime`.
- **If this proves mistaken:** switch the interface to `blockStartFrame`.

### D5: Low-mode window 2048 → 1536 (deviation from §6.1; T6-3, T6-5)

**Finding.** In the first accuracy run, vowel-a with ±60¢ vibrato scored RPA 0.888–0.896 in the clean, 30 dB and 20 dB cells, under the 0.90 gate. All misses were dropouts at MIDI 40–47, the notes analysed in low mode.

- MPM did pick periods 2–3× too long (about 41 or 27 Hz at clarity ≈ 1.0), and the 60 Hz floor turned them into dropouts.
- That is a symptom. The 42.7 ms window smears the vibrato and pulls the true-period NSDF peak below 0.9 of the maximum, so a spurious long-lag peak wins. At long lags the window barely overlaps its shifted copy.

**Alternatives measured and rejected** (W = window length in samples):

- **Lag cap, low mode only**, limiting the period search to sr/60 samples (the engine's 60 Hz floor; 800 at 48 kHz) or to W/2 (1024 at W = 2048):
  - either cap removed every sub-harmonic pick (463 → 0), but those frames then failed the clarity gate (144 → 602), so RPA moved only 0.8962 → 0.8965;
  - the sr/60 cap in normal mode as well cost up to −0.002 on 10 dB pink cells;
  - with W = 1536 neither cap changes the matrix, and on single notes W/2 made MIDI 36 worse (1.000 → 0.727). Not added.
- **W/2 cap in both modes:** E2 and F2 never enter low mode and read an octave up on every frame.
- **Start at the first positive zero crossing:** the key-maximum search already does this.

**Decision.** `LOW_WINDOW = 1536`: about 2 periods at the 60 Hz floor (1.92 at 48 kHz, 2.09 at 44.1 kHz). `RING_SIZE` stays 2048 because the index mask needs a power of two.

**Effect** (scratch copy of the Task 6 harness, hop 256):

| Cell or group                | 2048            | 1536            |
| ---------------------------- | --------------- | --------------- |
| vib±60, clean                | 0.8962          | 0.9856          |
| vib±60, 20 dB white / pink   | 0.8884 / 0.8890 | 0.9798 / 0.9807 |
| vib±60, 10 dB white / pink   | 0.4794 / 0.7592 | 0.4991 / 0.7832 |
| 10 dB cells without vibrato  | 0.929–0.963     | 0.929–0.961     |
| Pooled clean (gate ≥ 0.90)   | 0.9795          | 0.9948          |
| Pooled 10 dB (gate ≥ 0.80)   | 0.8798          | 0.8878          |

On single ±60¢ notes started from silence, 1536 raised RPA from 0.37–0.58 to 0.64–1.00, but did not fully fix them (see Known limits). Only a looser clarity gate plus the sr/60 cap did (clarity 0.80 + cap: lowest 0.988). That would change a §6.1 gate, so it was not adopted.

### D6: Accuracy harness (T6-1, T6-2, T6-3, T6-5)

- **Design (T6-1):**
  - one continuous ascending stream per condition (MIDI 40→76, 1 s notes, 0.3 s tails);
  - noise added per note, relative to that note's RMS;
  - only the first 50 ms after each onset skipped;
  - gates pooled per group, frame-weighted;
  - the "clean" group includes the 30 and 20 dB cells.
- **Stricter checks added; no gate loosened:**
  - the 44.1 kHz cells are also gated on their own, per group (T6-2);
  - every clean-group cell must reach RPA ≥ 0.90 on its own (T6-3);
  - each stream must yield exactly one engine frame per hop.
- **`tests/accuracy/low-male-vibrato.test.ts` (T6-5):** vowel-a with 5.5 Hz vibrato, MIDI 36–47, each note from silence through a fresh analyser and engine, at 48 and 44.1 kHz.
  - Low mode engages if and only if the vibrato trough is below 110 Hz (MIDI ≤ 45).
  - ±30¢: per-note RPA ≥ 0.90 and 0 octave errors.
  - ±60¢: 0 octave errors, every voiced frame within ±50¢, and RPA ≥ 0.60. The 0.60 is a regression guard below the measured lowest score, not an acceptance gate.

### D7: Hop 256 → 128, octave confirmation 4 → 8 frames, onset pass-through (deviation from §6.1; T9-1, T9-2, T9-4)

**Finding.** With spec parameters the Task 9 probe measured p95 33.8 ms (39.6 in a parallel run) against the ≤ 30 ms gate. That is the floor those parameters allow, because the probe measures onset detection:

- most of the 1024 window must hold tone before clarity reaches 0.90 (23.2 ms at 44.1 kHz);
- the onset can land up to one hop before the next frame;
- median-3 needs a second voiced frame (one more hop);
- delivery adds about 3 ms (up to 9).

That sums to about 2.9 + 23.2 + 5.8 + 5.8 + 3 ≈ 40 ms at 44.1 kHz, matching the measured max of 39.6. §10.2 budgets half a window and leaves out the wait for the next frame, so with hop 256 the gate cannot be met by construction.

**Options measured** (headless Chromium at 44.1 kHz; p95 in ms):

| Option | Result |
| --- | --- |
| Hop 256 (spec) | 33.8 on 3 of 3 runs. Fails. |
| Hop 256 + pass-through | 30.9 / 30.9 / 28.0. Fails 2 of 3. |
| Hop 128 + guard 8 | 25.0–30.8. Flaky: fails 4 of 9 full-suite runs and 1 of 10 runs alone. |
| **Hop 128 + guard 8 + pass-through** | **22.2–25.1. Passes 10/10 alone and 7/7 full-suite.** |

Readings fall on 2.9 ms steps (128 samples at 44.1 kHz). Running the spec in isolation (it also failed alone) and adding trials beyond the plan's 20 were both rejected as fixes for the engine's latency. D12 later runs the spec after the rest of the suite, as a harness change made once the engine passed alone; it is not a substitute for this decision.

**Decision.**

- `HOP = 128`: one frame per render quantum.
- `OCTAVE_CONFIRM_FRAMES = 8`, which keeps the spec's guard duration in time.
- Onset pass-through in `engine.ts`: when the guard output is voiced and the two previous guard outputs are unvoiced, emit it unchanged; otherwise use median-3.
- Low-mode entry and the median stay at 3 frames (T9-2).
- The measurement definition and the 30 ms / 20-trial gate are unchanged.

**What pass-through allows.** A lone voiced frame that passed every gate now shows for one frame (2.9 ms) before the median clears it. A pitch change inside a voiced run is smoothed as before. In the synthetic suite those frames are correct-pitch frames in 10 dB noise (RPA rose 0.8865 → 0.9029), and noise-only tails produce none. Scoring must ignore note events shorter than the minimum note length (spec §6.2, ≥ 250 ms), so one-frame pass-through specks can't affect scores.

**Cost.**

- Frame and message rate doubles: 375/s at 48 kHz.
- CPU is about 65 µs per frame (2.5% of a core), or 120 µs in low mode (4.5%), measured in Node.
- The median spans 5.8 ms instead of 11.6.
- Hop 128 + guard 8 without pass-through gave pooled 0.993 / 0.8865. The matrix has no octave jumps, so the guard length doesn't move these figures.

### D8: Smaller rulings

- **Guard before median (T6-4):** §6.1 lists median then octave guard. The plan and the code guard first, which keeps the median from mixing octaves. This should be raised when the spec is next revised.
- **Debug hook (Task 7/9 note):** `window.__scai` (engine and `measureLatency`) is reachable on the deployed Pages site under `?debug=1`. This is deliberate: e2e and manual latency checks need it, and it exposes no data and makes no network calls. The probe module ships in the bundle but only runs from the hook.
- **E2E harness (T9-5, T9-6):** `reuseExistingServer` was tried and reverted, because it can test a stale build and did not fix Vite's preview lock. Pause a few seconds between local Playwright runs.

### D9: Window sizes scale with the sample rate (ruling F-1)

**Finding (final branch review).** All sizes were fixed in samples, so at high native rates the windows shrink in milliseconds. At 96 kHz the 1024 window is 10.7 ms, and low mode never engages. Voiced fraction for a steady harmonic tone: 82.4 Hz 0.00, 98 Hz 0.09, 110 Hz 0.37. Notes at or below about 110 Hz are mostly lost at 88.2 and 96 kHz.

**Decision.** Multiply every sample-count size (normal window, low window, ring, hop) by k, so the analysis keeps §6.1's timing in milliseconds at the native rate, with no resampling:

- **k = the smallest power of two ≥ sampleRate / 48000**, giving 1 at 44.1/48 kHz, 2 at 64–96 kHz and 4 at 176.4/192 kHz.
- k = 1 at 44.1 and 48 kHz, so the accuracy and latency evidence below is unchanged.
- The controller's first draft, `max(1, round(sampleRate/48000))`, was amended for two reasons:
  - **Ring mask:** the ring index uses a power-of-two mask, and round can give k = 3 (e.g. 128 or 144 kHz), which breaks it.
  - **64 kHz:** round gives k = 1 there, and 82.4 Hz then stays in normal mode (voiced 0.94). With k = 2 it is voiced 1.00 in low mode.
- Measured on the same tone with scaled sizes: 82.4, 98 and 110 Hz are voiced and correct 1.00 at 64, 96, 176.4 and 192 kHz, and low mode engages.

**CPU** (Node, per frame; frame rate in frames/s is unchanged):

| Rate | k | Normal mode | Low mode |
| --- | --- | --- | --- |
| 48 kHz | 1 | 66 µs (2.5% of a core) | 119 µs (4.4%) |
| 96 kHz | 2 | 126 µs (4.7%) | 281 µs (10.5%) |
| 192 kHz | 4 | 279 µs (10.4%) | 547 µs (20.5%) |

Every case stays well inside the 2.7 ms hop. The heap test should also run at k = 2.

**Tests:** pitch-core unit tests and accuracy cells at 88.2 and 96 kHz for MIDI 40–47 (low mode engages, RPA ≥ 0.90, 0 octave errors), plus a unit test of k at 44.1, 48, 64, 88.2, 96 and 192 kHz.


### D10: Jump guard against real-voice spikes (amendment, 2026-12-31)

**Context.** The owner's first real-voice test drew vertical spikes from the sung note to the bottom of the canvas, at note starts and mid-note. They come from one- or two-frame readings far below the sung note (sub-harmonic picks) that got past the engine:
- onset pass-through showed a wrong first frame at once;
- median-3 averaged a good reading with a bad one next to a dropout;
- the guard only caught jumps of exactly 12 ± 1 semitones.

The synthetic tests had no such glitches.

**Decision.**
- Generalise the octave guard into a jump guard, with the parameters in the table above.
- Draw a jump of more than 2 semitones between consecutive frames as a new segment, so a leap is never a vertical stroke.
- Grow the view to keep the voice in sight (target ±7 at minimum, plus a 2-semitone margin around every voiced frame in the 10 s window).
- Regression tests: `tests/unit/pitch/engine-glitch.test.ts`, `tests/unit/ui/view-range.test.ts`.

**Latency.** Confirming every onset on its second frame added one hop and pushed pipeline p95 to 30.9 ms, over the 30 ms gate. The gate was not raised. Instead, a first frame within 5 semitones of the last sung note is trusted at once. Phrases usually restart nearby, so normal singing gets no added delay. Measured afterwards: p50 22.2 ms, p95 25.1–28.0 ms over 5 runs (all pass). Later runs showed the gate had become flaky; see D11.

**Accuracy** (pooled; before → after):

| Condition | RPA | FA | Octave errors |
|---|---|---|---|
| Clean | 0.9938 → 0.9938 | 0.0025 → 0.0027 | 0 |
| 10 dB | 0.9029 → 0.9028 | 0 | 0 |

The hardest single cell, vowel-a vib±60 in 10 dB white noise, was already weak before the change at 0.54; it stays a known limit.

### D11: Rising-edge onset confirmation (amendment, 2026-12-31)

**Finding.** After D10 the latency probe gave pipeline p95 25.1, 28.0 or 30.9 ms from run to run. Instrumented runs (14 runs × 20 trials, raw worklet frames and engine frames logged per onset) showed:

- **No wrong readings.** In 500 logged onsets (these runs plus the trials of the options below), no raw frame that passed the clarity gate was off the 220 Hz tone. Off-pitch onset frames (44 Hz, 230–234 Hz) all had clarity ≤ 0.53.
- **The first trial paid the guard.** Trial 1 has no last sung note, so D10's 2-frame confirmation applied: it was shown one hop (2.9 ms) after its first gated frame. Trials 2–20 restart within 5 semitones and were shown at once.
- **The first trial also has the most delivery delay.** It starts 277 ms after the engine, while the main thread is still starting up. Messages arrive 3–9 ms late.
- Together, trial 1 was the slowest trial in all 14 runs (28.0 ms in 9, 30.9 ms in 5). The other 266 trials reached 28.0 ms 4 times and 30.9 ms never.
- The gate uses nearest-rank p95 of 20 trials, which is the second-slowest. So one other trial at 30.9 ms failed the run. Before D10 it took two.
- The frame just before the first gated frame was the tone at clarity 0.83–0.90, rms within 1 dB (160 onsets). The window is still filling, so clarity is just short of 0.90.

**Decision.** This applies only while the guard has no accepted note (at the start, after `reset()`, or after a silence longer than 8 frames). The 5-semitone rule is tried first. If it does not apply, a fully gated frame is believed at once when the **immediately preceding frame**:

- passed every gate, with the clarity threshold lowered to **0.80** (rms and 60–1100 Hz unchanged), and
- is within **1 semitone** of it.

Otherwise D10's 2-frame rule applies unchanged.

- The rising-edge frame is evidence only. It is never shown.
- The in-note jump confirmation does not use it.
- `reset()` clears it.
- 0.80 is a constant (`RISING_EDGE_CLARITY`), not an `EngineOptions` field.

**Why this doesn't bring back spikes.** Only a frame that passed every gate is ever shown. Two consecutive agreeing frames are still needed; only the earlier one's clarity threshold drops from 0.90 to 0.80. A wrong first reading that does get through can be held by the jump guard for up to 9 frames before the next note is accepted (see Known limits). The D10 glitch tests pass unchanged.

**Alternatives** (headless Chromium, 44.1 kHz; p95 in ms):

| Option | Result |
| --- | --- |
| D10 alone | 25.1 ×10, 28.0 ×4 (14 runs) |
| Count only frames within ±50¢ of the tone | No change: all 500 first voiced frames were already within ±50¢. |
| Uncounted warm-up trial | Rejected: hides the first-note cost a real session pays. |
| Hop 96 | 25.1 ×5. Rejected: changes every frame-count constant's duration, needs accuracy re-proven, about 33% more CPU. |
| Trust a high-clarity first frame | Rejected: the glitch tests use clarity 0.95 for glitch frames, and real-voice glitch clarity is unknown. |
| **Rising-edge confirmation** | **25.1 ×6 as a prototype; 25.1 ×5 as built (see Evidence).** |

**Accuracy** (pooled): the same before and after D11, to 4 decimals. Clean RPA 0.9938, FA 0.0027; 10 dB RPA 0.9028, FA 0; no octave errors.

**Tests:** the "rising-edge onset confirmation" cases in `tests/unit/pitch/engine-glitch.test.ts`.

**What remains.** Trial 1 still carries the start-up delivery delay. It is real for a note sung right after Start, so the probe keeps counting it. The measurement definition, the 30 ms gate and the 20 trials are unchanged.

### D12: The latency spec runs alone, after the rest of the e2e suite (amendment, 2026-12-31)

**Finding.** After D11 the spec passed alone in about 16 of 17 runs (p95 25.1, sometimes 28.0 or 22.2). In the full suite with Playwright's default 2 workers, QA saw one of two runs fail: p95 30.9 ms, with render p95 16.5 ms. A second headless Chromium was running engine and live-pitch specs at the same time. The gate takes nearest-rank p95 of 20 trials (the second-slowest), and readings fall on 2.9 ms steps, so two trials delayed one step by CPU contention fail the run. The engine is the same in both settings; only the competing browser differs.

**Decision.** `playwright.config.ts` has two projects. `chromium` runs every spec except `latency.spec.ts`. `latency` runs only that spec and has `dependencies: ["chromium"]`, so Playwright starts it once all other tests have finished and nothing else runs alongside it. It stays inside `npm run test:e2e` and CI. The 30 ms gate, the 20 trials and the measurement definition are unchanged.

**Why this is honest.** The target (§10) is one app on the learner's machine. A second headless browser running unrelated tests is test-harness load, not part of the product pipeline, so removing it measures the product more faithfully. It does not hide the start-up and main-thread costs that are real: trial 1 still pays the start-up delivery delay (D11), the app's own page and worker still run, and the probe is unchanged. D7's rejection of isolation still stands in its own context: there, the spec failed alone too, so isolation would have hidden a parameter problem.

**Alternatives.**

| Option | Result |
| --- | --- |
| Raise the limit | Rejected: binding. |
| More trials | Rejected: the plan fixes 20 (D7). |
| `--workers 1` for the whole suite | Rejected: slows every run to fix one spec, and depends on how the suite is invoked. |
| `test.describe.configure({ mode: "serial" })` | Rejected: serial applies within the file only; the other worker still runs concurrently. |
| Retries for the latency spec | Rejected: a retry until green weakens the gate more than removing outside load does. |
| **Own project with `dependencies`** | **Accepted.** |

**Costs.**

- If any `chromium` test fails, Playwright skips the latency spec. The run is red anyway; fix the failure, or run the gate alone with `npx playwright test --project latency --no-deps`.
- A file filter such as `npx playwright test tests/e2e/latency.spec.ts` still runs the whole `chromium` project first. Use `--project latency --no-deps` for a single run.
- About 1 s is added to the suite, since the spec no longer overlaps other tests.

**Evidence** (full suite, `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run test:e2e -- --trace off`, about 5 s apart; pipeline ms):

| Run | p50 | p95 | max | Render p95 |
| --- | --- | --- | --- | --- |
| 1 | 22.2 | 25.1 | 25.1 | 13.9 |
| 2 | 22.2 | 25.1 | 28.0 | 14.8 |
| 3 | 22.2 | 25.1 | 30.9 | 14.9 |
| 4 | 22.2 | 25.1 | 28.0 | 16.3 |

Three attempts did not count. In one, three `tone.spec.ts` tests that were still in progress failed, so the latency spec was skipped as designed. In two, port 4173 was already in use by another session. Run 3's max of 30.9 ms was one trial, so the second-slowest was still 25.1.

### D13: The applied noise floor is capped at −60 dBFS (amendment, 2026-12-31)

**Finding.** Spec §6.1 gates voicing at `rms ≥ noiseFloor + 12 dB` and the mic check (Task 6) measures the floor, but neither §6.1 nor §10 bounds it. In the final Week 2 review, a noisy mic check (fake mic at about −20 dBFS) set the floor near −20, so the gate sat near −8 dBFS and normal singing read as unvoiced for the rest of the session. The e2e "noisy room warns but continues" case, singing on the same input after the check, voiced **0 of 173** frames before the fix and **more than 90 %** after it.

**Decision.** `src/audio/engine.ts` exports `NOISE_FLOOR_CAP_DB = -60` and `appliedNoiseFloor(db) = min(db, NOISE_FLOOR_CAP_DB)`. `AudioEngine.setNoiseFloor(db)` forwards the capped value to the domain `PitchEngine`, so every caller gets the cap: the mic check now, and Tasks 8–10 when they reapply the saved floor. The domain `PitchEngine.setNoiseFloor` stays a plain parameter (its unit tests set floors such as −40 on purpose). The mic check still saves the raw measured value as `noiseFloorDb` and uses it for the noisy-room warning (floor above −45 dBFS), so the learner is still told the room is noisy.

**Alternatives.**

| Option | Result |
| --- | --- |
| Cap in the mic check only | Rejected: later callers reapplying the saved floor would bypass it. |
| Cap in the domain `PitchEngine` | Rejected: it is a pure parameter with tests at other floors; the cap is a device-policy choice. |
| Save the capped value | Rejected: the noisy warning and later diagnosis need the real measurement. |
| Block the session when the room is noisy | Rejected: the plan says a noisy room warns but continues. |
| **Cap in `AudioEngine.setNoiseFloor`** | **Accepted.** |

**Consequences.**

- In a noisy room the gate stays at −48 dBFS, so a voice quieter than about −48 dBFS reads as unvoiced, and room noise above the gate can pass the rms gate. The clarity gate (0.90) is then the main defence against phantom notes from noise.
- Floors are not clamped from below: a very quiet room (for example −90) gives a gate at −78 dBFS, as before. The default floor (−70) is under the cap and unchanged.
- The value −60 is provisional. **Owner check:** in the next real-voice session, note the measured floor in the owner's room and whether soft singing reads as voiced; revisit the cap if quiet singing drops out or noise shows as notes.

**Tests:** `tests/unit/audio/noise-floor-cap.test.ts`; the "noisy room warns but continues" case in `tests/e2e/mic-check.spec.ts`.

## Consequences

- **Latency:** low-mode window delay falls from 21.3 to 16 ms (D5). Onset detection is about 9 ms faster (D7).
- **First note with no recent reference:** shown on its first gated frame when its rising edge agrees (D11); otherwise one hop later (D10).
- **Spec corrections for its next revision:**
  - §10.2 should budget the analysis stage as onset detection (window fill plus next-frame wait), not half a window, with a 2.7 ms smoothing row;
  - §6.1 and §10.1 should give hop 128 and a 1536 low window;
  - §6.1 should give the guard-then-median order;
  - §6.1 should call pitchy MIT.
- **Mic or context loss (ruling F-2):** losing the mic or the audio context mid-session stops the engine and shows the existing `micUnknown` copy. A wall-clock staleness rule keeps the readout from holding a stale pitch.
- **Frame time:** `t` jumps back 256 samples (5.3 ms at 48 kHz) on entering low mode and forward on exit. Consumers draw in arrival order or clamp `t` so it never decreases.
- **Octave re-onset:** `accepted` survives silence. A new note an octave away from the last one is held for 7 frames by the guard and shown for 8 after the median (≈ 23 ms at 44.1 kHz) before the new note appears. Alternating octaves share one pending run.

### Known limits

- **Wide vibrato on low notes:**
  - C2–A2 (MIDI 36–45) with ±60¢ vibrato, from silence, drops up to 32% of frames (worst: 44.1 kHz, MIDI 40). These show as gaps in the line, never off-pitch notes; ±30¢ is unaffected.
  - Candidate fix, to be decided on real data: clarity 0.80 in low mode plus the sr/60 lag cap. pYIN is the fallback.
- **Vibrato at 10 dB SNR:**
  - In white noise at 10 dB the NSDF peak tops out at about S/(S+N) ≈ 0.91, so vibrato pushes frames under the 0.90 clarity gate.
  - Cells under 0.80: vib±30 white 0.792, vib±60 white 0.541. The pooled gate passes.
  - Revisit with the vocadito and owner-recording runs (§11.2).
- **Real-voice onsets after D11:** a wrong-pitch reading preceded by a 0.80–0.90 frame at the same wrong pitch is now shown, where D10 would have needed a second gated frame.
  - QA measured the worst case: input `[–, –, 45 @ 0.85, 45 @ 0.95, 57 × 12]` shows MIDI 45 for **9 frames** (≈ 26 ms at 44.1 kHz) until the jump guard accepts 57. The D10 engine showed nothing until 57.
  - The oscillator probe saw no off-pitch frame with clarity ≥ 0.90 in 500 onsets. Only synthetic tests and the probe cover this.
  - Re-check in the owner's next real-voice session: the first note after Start, or after a long silence, more than 5 semitones from the last note.
  - Candidate tightening if spikes appear: require the rising-edge frame's rms to be within a few dB of the gated frame.
- **Periodic room noise** (mains hum, fan tones): untested for phantom notes. Covered by real recordings in M1.
- **Bluetooth headsets:** high input latency, and using the headset mic usually switches it to the narrow-band HFP profile (8 or 16 kHz). Out of the latency target; the UI should recommend a wired or built-in mic.
- **Safari and Firefox:** unverified. Their spec target is p95 ≤ 80 ms.
- **CI:** GitHub Actions has not run yet (account billing), so all evidence below is from local runs. CI-runner latency margin is unproven.
- **Manual loopback check:** pending (Task 11 Step 5). The owner hums sudden notes and records the browser and mic here.

## Evidence

All runs were on the final Week-1 code, except where a heading says otherwise.

### Accuracy (`npx vitest run tests/accuracy --silent=false`; 63/63 tests pass; matrix 66 s)

Pooled, frame-weighted:

| Group | sr  | RPA    | Octave | FA     | Voiced frames | Unvoiced frames | Gate (RPA / FA / octave) |
| ----- | --- | ------ | ------ | ------ | ------------- | --------------- | ------------------------ |
| clean | all | 0.9938 | 0      | 0.0027 | 407389        | 128531          | ≥ 0.90 / ≤ 0.10 / ≤ 2%   |
| clean | 44100 | 0.9953 | 0    | 0.0047 | 12109         | 3821            | ≥ 0.90 / ≤ 0.10 / ≤ 2%   |
| 10 dB | all | 0.9029 | 0      | 0      | 182330        | 57526           | ≥ 0.80 / ≤ 0.15 / ≤ 4%   |
| 10 dB | 44100 | 0.9602 | 0    | 0      | 24218         | 7642            | ≥ 0.80 / ≤ 0.15 / ≤ 4%   |

Per cell (octave errors are 0 in every cell):

| sr | Timbre | Noise | RPA | FA | Voiced | Unvoiced |
| --- | --- | --- | --- | --- | --- | --- |
| 48000 | saw | clean | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | saw | 30 dB white | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | saw | 30 dB pink | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | saw | 20 dB white | 0.9951 | 0.0017 | 13176 | 4157 |
| 48000 | saw | 20 dB pink | 0.9951 | 0.0022 | 13176 | 4157 |
| 48000 | saw | 10 dB white | 0.9631 | 0 | 13176 | 4157 |
| 48000 | saw | 10 dB pink | 0.9537 | 0 | 13176 | 4157 |
| 48000 | vowel-a | clean | 0.9955 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-a | 30 dB white | 0.9954 | 0.0029 | 13176 | 4157 |
| 48000 | vowel-a | 30 dB pink | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-a | 20 dB white | 0.9950 | 0.0019 | 13176 | 4157 |
| 48000 | vowel-a | 20 dB pink | 0.9951 | 0.0024 | 13176 | 4157 |
| 48000 | vowel-a | 10 dB white | 0.9496 | 0 | 13176 | 4157 |
| 48000 | vowel-a | 10 dB pink | 0.9538 | 0 | 13176 | 4157 |
| 48000 | vowel-i | clean | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-i | 30 dB white | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-i | 30 dB pink | 0.9955 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-i | 20 dB white | 0.9951 | 0.0017 | 13176 | 4157 |
| 48000 | vowel-i | 20 dB pink | 0.9954 | 0.0019 | 13176 | 4157 |
| 48000 | vowel-i | 10 dB white | 0.9713 | 0 | 13176 | 4157 |
| 48000 | vowel-i | 10 dB pink | 0.9518 | 0 | 13176 | 4157 |
| 48000 | vowel-u | clean | 0.9956 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-u | 30 dB white | 0.9954 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-u | 30 dB pink | 0.9955 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-u | 20 dB white | 0.9952 | 0.0014 | 13176 | 4157 |
| 48000 | vowel-u | 20 dB pink | 0.9953 | 0.0024 | 13176 | 4157 |
| 48000 | vowel-u | 10 dB white | 0.9737 | 0 | 13176 | 4157 |
| 48000 | vowel-u | 10 dB pink | 0.9526 | 0 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | clean | 0.9957 | 0.0029 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | 30 dB white | 0.9957 | 0.0029 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | 30 dB pink | 0.9957 | 0.0026 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | 20 dB white | 0.9951 | 0.0014 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | 20 dB pink | 0.9953 | 0.0022 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | 10 dB white | 0.7920 | 0 | 13176 | 4157 |
| 48000 | vowel-a vib±30 | 10 dB pink | 0.9245 | 0 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | clean | 0.9874 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | 30 dB white | 0.9869 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | 30 dB pink | 0.9869 | 0.0031 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | 20 dB white | 0.9829 | 0.0017 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | 20 dB pink | 0.9835 | 0.0019 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | 10 dB white | 0.5412 | 0 | 13176 | 4157 |
| 48000 | vowel-a vib±60 | 10 dB pink | 0.8019 | 0 | 13176 | 4157 |
| 44100 | saw | clean | 0.9953 | 0.0047 | 12109 | 3821 |
| 44100 | saw | 10 dB white | 0.9641 | 0 | 12109 | 3821 |
| 44100 | saw | 10 dB pink | 0.9563 | 0 | 12109 | 3821 |

**Low male with vibrato** (`low-male-vibrato.test.ts`, all pass; per-note RPA, MIDI 36–47 from silence):

- **±30¢:** every note 1.000 at both rates.
- **±60¢:**
  - 48 kHz: 0.835–1.000;
  - 44.1 kHz: 0.682–1.000 (lowest MIDI 40);
  - no octave errors, and no voiced frame more than 50¢ off.
- **Low mode:** engages for MIDI ≤ 45 only.

### Latency (`tests/e2e/latency.spec.ts --repeat-each 3 --workers 1`; 3/3 pass)

This is headless Chromium at its measured rate of 44.1 kHz (`baseLatency` 10 ms). The source is an oscillator (sawtooth 220 Hz, gain step 0 → 0.3), not a mic. The figures cover onset to main-thread receipt of the first voiced frame (20 trials per run). They exclude mic hardware and OS input buffering. `renderMs` runs from receipt to the next `requestAnimationFrame`, not to pixels on glass.

| Run | Pipeline p50 (ms) | Pipeline p95 (ms) | Pipeline max (ms) | Render p50 (ms) | Render p95 (ms) |
| --- | --- | --- | --- | --- | --- |
| 1 | 22.2 | 25.1 | 28.0 | 9.5 | 16.1 |
| 2 | 22.2 | 25.1 | 30.9 | 5.9 | 15.5 |
| 3 | 22.2 | 25.1 | 25.1 | 5.3 | 14.8 |

Gate: pipeline p95 ≤ 30 ms. The earlier repeated runs (10/10 alone, 7/7 full-suite) ranged 22.2–25.1.

### Latency after D11 (commit 7852fbb; 5/5 pass)

Same probe and browser; 5 consecutive single runs (`--workers 1`, 5 s apart).

| Run | Pipeline p50 (ms) | Pipeline p95 (ms) | Pipeline max (ms) | Render p50 (ms) | Render p95 (ms) |
| --- | --- | --- | --- | --- | --- |
| 1 | 22.2 | 25.1 | 25.1 | 4.8 | 14.5 |
| 2 | 22.2 | 25.1 | 28.0 | 7.2 | 16.3 |
| 3 | 22.2 | 25.1 | 25.1 | 7.5 | 13.8 |
| 4 | 22.2 | 25.1 | 25.1 | 5.3 | 15.1 |
| 5 | 22.2 | 25.1 | 28.0 | 7.2 | 13.9 |

- In the 6 prototype runs, trial 1 was shown on receipt of its first gated frame every time (25.1 ms ×3, 28.0 ×2, 30.9 ×1).
- These are idle-machine runs. They do not cover the full e2e suite or a loaded machine, where the flakiness was seen.

**Voice-to-pixel estimate** against the owner's target of p95 ≤ 60 ms:

- typical: pipeline 22 + mic 10 + rAF 8 + scan-out 5 ≈ 45 ms;
- worst case: summing the p95s and the spec's worst-case budgets gives 25 + 20 + 16 + 10 ≈ 71 ms;
- unconfirmed until the manual loopback check.

### Latency re-run with the DB worker (2027-01-01, commit 07a0143; all runs pass)

This is the re-run PR #11 asked for, with Week 2 Tasks 8–10 complete and the SQLite worker starting at page load. Local container, Chromium at 44.1 kHz (`baseLatency` 10 ms), `--trace off`.

| Setting | Pipeline p50 (ms) | Pipeline p95 (ms) | Pipeline max (ms) | Render p95 (ms) |
| --- | --- | --- | --- | --- |
| Full e2e suite, 82 tests, latency project last and alone (D12) | 25.08 | 25.08 | 25.08 | 0.9 |
| `--project latency --no-deps`, 5 separate runs | 25.08 | 27.98 in all 5 | 27.98 (3 runs), 30.88 (2 runs) | about 0.8–0.9 |

- An earlier batch of 5 solo runs gave p95 25.08 (2 runs) and 27.98 (3 runs).
- **Margin:** the solo p95 is about 2 ms under the 30 ms gate, less than one 128-sample hop (2.9 ms). The gate takes the second-slowest of 20 trials, so a run fails if two trials reach 30.88 ms.
- **Compared with the after-D11 runs:** solo p50 is 25.08 ms, up from 22.2 ms. The cause has not been isolated. Per-trial timings were not recorded, so this run does not show what trial 1 costs with the DB worker starting alongside it (D11).
- **Action:** no change to any decision or to the gate. Watch the margin at later re-runs. If the gate fails or p95 stays at 27.98 ms or above, log per-trial timings, with and without the DB worker at page load, before changing anything.
- Back-to-back solo runs can fail at web-server start while the previous preview server is still shutting down. Wait for it to exit; this is not a latency failure.

### Latency margin ruling, Week 3 track A (2027-01-01, commit b861e63)

The Week 3 plan's margin rule triggered: after about 11 min of e2e load, 5 solo runs on `feat/week-3-hygiene` gave p95 27.98, 30.88, 27.98, 27.98, 30.88. The next batch gave 25.08 ×5; main at the same time gave 25.08 ×4 and 30.88 ×1. Track A changed only UI and DB code (i18n move, warm-up and baseline robustness, fallback-mic notice, H2 timestamp query). It made no audio, worklet or probe change; b861e63 only adds `pipelineTrialsMs` to the debug probe report.

Environment: 4-core cloud container, restarted at 07:26 UTC, running the accuracy matrix about 3× slower than the owner's machine (over 200 s against 66 s). GitHub Actions is still unavailable. Command per run: `npx playwright test --project latency --no-deps --trace off`, 5–8 s apart. All readings fall on 2.9 ms steps (19.27, 22.18, 25.08, 27.98, 30.88).

**Per-trial logging, with and without the DB worker** (two consecutive blocks, not interleaved). "Without" made `getAppDb` never settle, which also stops every repo-dependent screen from rendering, so it removes UI work as well as the worker.

| Condition | p95 per run (ms) | Gate fails | Trials ≥ 27.98 | Trial 1 ≥ 27.98 |
| --- | --- | --- | --- | --- |
| With DB worker (as committed) | 30.88 ×5 | 5/5 | 26/100, at indexes 1–19 | 3/5 |
| Without DB worker or repo UI | 30.88, 25.08, 25.08, 22.18, 25.08 | 1/5 | 8/100 | 1/5 |

**Interleaved A/B on an idle machine** (controller). A = main d30feec plus the b861e63 probe patch; B = the branch at b861e63. Alternating A, B, 8 s apart. Both conditions start the DB worker at page load.

| Run | A p95 | A max | B p95 | B max |
| --- | --- | --- | --- | --- |
| 1 | 22.18 | 25.08 | 25.08 | 27.98 |
| 2 | 25.08 | 25.08 | 25.08 | 25.08 |
| 3 | 25.08 | 25.08 | 22.18 | 22.18 |
| 4 | 25.08 | 25.08 | 25.08 | 25.08 |
| 5 | 25.08 | 30.88 | 30.88 | 30.88 |

In run 5 both conditions had a slow trial 1 (A 30.88; B 30.88 in trials 1 and 2). A failed 0/5 and B 1/5, a difference of one run in ten, which is within noise.

**Ruling.**

- **No regression in the branch.** Track A touches no code on the measured path. The only controlled comparison (A/B) cannot tell main from the branch, and main also failed 1 of 5 runs in the earlier batch. The 5/5 failure block came late in a loaded session and was not interleaved, so machine drift is not controlled for. Nothing in the branch needs fixing before merge.
- **The margin problem is real and predates this PR.** The slow trials track the DB worker and repo-dependent UI, which have been on main since Week 2 Tasks 8–10 (see the re-run above, where solo p50 rose from 22.2 to 25.08 ms). They are spread over all trial indexes, so this is ongoing main-thread or CPU contention during the session, not only D11's start-up cost on trial 1. The effect is in the product, not just the harness, so D12's reasoning does not apply: it must not be removed from the measurement.
- **The gate is unchanged:** 30 ms, 20 trials, nearest-rank p95, the same probe, and no retries (D12). No warm-up trial (D11).
- **Before merge:** run `npm run test:e2e` once (the D12 invocation) on the branch and put its p95 and `pipelineTrialsMs` in the PR description. If it passes, merge. If it fails, report the failure as it is, without re-running it to green. Then repeat the interleaved A/B against main. At parity, the owner decides whether to merge with a gate that also fails on main; the architect does not decide that.

**Protocol changes (from now on).**

- Any claim that a branch caused a latency change needs an interleaved A/B against main on the same machine (at least 5 pairs, with per-trial timings). Sequential blocks may show a trend but cannot attribute it.
- Record `pipelineTrialsMs` with every latency result quoted in a PR or ADR.
- Container results are evidence about attribution, not about margin on the target machine. The margin stays unproven until a run on the owner's machine or on CI.

**Follow-up (does not block this PR; must land before Week 3 closes).** A `developer` spike, with `qa` measuring, to find which part of the DB path costs the time. Use interleaved A/B with per-trial logs and one change per condition:

- (a) the worker is started but the repo UI does not render;
- (b) the repo UI renders from an in-memory `Repo`, with no worker;
- (c) `getAppDb()` is deferred until after first paint or idle, with the rest unchanged.

If the worker's start-up (wasm, OPFS, migrations) or steady chatter is the cause, the likely fix is to defer or stagger DB start so it does not overlap engine start, and to make sure no repo query or re-render runs at audio-frame rate. If it is UI rendering, fix the renders. Any fix that changes a decision gets its own amendment here. The gate does not move.

### DB-worker latency spike, Week 3C (2027-01-01)

This is the follow-up the track A ruling required before Week 3 closes. A `developer` spike with `qa` measuring; the spike code was an uncommitted patch in a detached worktree, and the branch is untouched.

**Setup.**
- Code: `feat/week-3-range-test` at 182d159 (the track A block was at b861e63). Built preview, served by `vite preview`.
- 4-core cloud container, 15 GiB, load average about 0.1 before and after. Headless Chromium 159.0.8154.112, 44.1 kHz, `baseLatency` 10 ms. 10:56–11:05 UTC.
- Runner: a fresh browser and context per run (empty OPFS), `goto /?debug=1&dbspike=X`, then `window.__scai.measureLatency()` straight away, as the latency spec does. 8 s between runs. Probe and gate unchanged.
- **Interleaved:** 5 rounds × 5 conditions = 25 runs; the start condition rotates each round (1: A0 a b c d; 2: a b c d A0; 3: b c d A0 a; 4: c d A0 a b; 5: d A0 a b c).
- One build; conditions chosen by a debug-only flag, one change each:
  - **A0:** as committed (control);
  - **a:** the worker starts at page load, but `RepoProvider` never hands the repo down (the screen stays on "Opening your saved data…");
  - **b:** `getAppDb()` returns a stub `Repo` (fresh-database answers, writes reject): no worker, wasm, OPFS, migrations or lazy repo chunk;
  - **c:** the DB open waits for `requestAnimationFrame` then `requestIdleCallback`;
  - **d:** as A0, plus range-sized writes while the probe runs: `sessions.start`, `range.saveCompleted` (20 sustain attempts built with `sustainRecord` / `saveAttempts`, 10 note events, voice-model and profile writes), `sessions.end`, then 1 s sleep; 12 cycles per run, 60 in total, 48 / 53 / 88 ms (min / median / max), no errors.
- Harness check: after reverting the patch, the committed spec (`--project latency --no-deps --trace off`) ran 3 times: p95 25.08 ×3, no trial above 25.08.

**Results.** "Slow" is a trial ≥ 27.98 ms. Gate: nearest-rank p95 of 20 trials ≤ 30 ms.

| Condition | p95 per run, rounds 1–5 (ms) | Gate fails | Slow trials | Slow trials (round, trial, ms) | Trial 1 slow | Median p50 | Mean trial | Max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A0 control | 25.08 ×5 | 0/5 | 1/100 | (5, 9, 27.98) | 0/5 | 22.18 | 22.79 | 27.98 |
| a worker, no repo UI | 25.08 ×5 | 0/5 | 1/100 | (3, 2, 30.88) | 0/5 | 22.18 | 22.64 | 30.88 |
| b stub repo, no worker | 25.08 ×5 | 0/5 | 1/100 | (1, 16, 27.98) | 0/5 | 22.18 | 22.87 | 27.98 |
| c deferred open | 25.08 ×5 | 0/5 | 0/100 | none | 0/5 | 22.18 | 22.56 | 25.08 |
| d writes during probe | 25.08 ×5 | 0/5 | 1/100 | (4, 1, 27.98) | 1/5 | 22.18 | 22.67 | 27.98 |

Render p95 was 0.5–0.7 ms in every run. The DB was ready 257–321 ms after navigation; the probe started at 50–64 ms.

`pipelineTrialsMs` per run, rounded to whole ms on the 2.9 ms steps (19 = 19.27, 22 = 22.18, 25 = 25.08, 28 = 27.98, 31 = 30.88). Full values are in the spike's `spike-raw.json` (scratch, not committed).

```
A0 r1  25,25,25,22,25,22,19,22,22,22,22,25,25,19,22,22,25,22,19,22
A0 r2  25,22,22,22,22,22,19,25,22,25,22,22,22,19,25,22,22,22,19,22
A0 r3  25,25,22,22,22,22,19,25,25,22,22,22,22,19,22,22,22,22,19,22
A0 r4  22,22,25,25,19,22,25,22,25,22,22,19,22,22,25,22,25,25,19,25
A0 r5  25,25,25,22,22,25,19,22,28,22,25,25,25,19,25,25,25,25,19,22
a  r1  25,25,22,25,22,22,19,22,22,22,22,19,19,22,22,22,22,22,25,19
a  r2  25,25,22,22,25,22,19,25,25,25,25,25,22,19,22,22,22,25,19,25
a  r3  25,31,25,22,25,22,19,22,22,22,25,25,25,19,22,22,25,22,19,22
a  r4  25,25,25,22,22,22,19,25,22,22,22,22,22,19,22,22,22,22,19,22
a  r5  25,22,22,22,22,22,19,25,22,22,22,25,22,19,22,22,22,25,19,22
b  r1  25,25,22,22,22,22,19,25,22,22,22,22,19,22,22,28,25,22,22,19
b  r2  22,22,22,25,25,22,19,22,25,22,25,25,22,19,25,22,22,22,22,19
b  r3  25,25,25,22,22,22,19,22,25,25,25,22,25,19,25,22,25,22,19,22
b  r4  25,25,22,25,25,25,19,22,22,22,25,25,22,19,25,22,22,22,19,22
b  r5  25,22,25,25,22,25,19,22,25,22,22,25,22,19,25,25,25,22,19,25
c  r1  22,25,22,25,19,22,22,25,25,22,25,19,22,25,25,22,22,22,19,22
c  r2  22,22,25,22,19,22,22,22,22,22,22,19,22,22,25,25,22,22,19,25
c  r3  25,25,22,22,22,22,19,22,22,22,22,22,25,19,25,22,25,22,19,22
c  r4  22,25,25,25,19,22,22,22,22,22,25,19,25,22,25,25,25,22,19,22
c  r5  22,25,22,25,19,22,22,22,22,25,22,19,22,22,22,22,25,22,19,22
d  r1  22,25,25,22,22,22,19,22,25,22,22,22,22,19,22,25,25,22,19,22
d  r2  25,22,22,22,22,22,19,25,25,22,25,22,25,19,22,22,25,22,19,25
d  r3  22,22,22,22,19,22,22,22,25,22,22,19,22,22,22,25,22,25,19,22
d  r4  28,25,25,25,22,22,19,25,22,25,22,22,22,19,25,22,22,22,22,19
d  r5  25,25,25,25,25,22,19,22,22,25,25,25,22,19,22,22,22,22,25,19
```

**Caveats.**
- **Different commit and machine state.** The track A block (26/100 slow with the worker) was at b861e63, late in a loaded session. This spike ran at 182d159 on an idle container and didn't reproduce the slow state even in the control. So it can't say whether the DB path makes things worse *under contention*.
- **c is a weak change.** The page is idle so early that deferring moved the open only from about 45 ms to about 90 ms after navigation (ready at about 280 ms either way).
- **The UI is small.** At `/?debug=1` on a fresh profile the app redirects to Welcome, so a and b say nothing about render cost on Home with data or on the range test screen.
- **d barely overlaps onsets.** Writes took about 5% of the probe time, so only a few trials can have coincided with one. It shows that occasional writes don't move the gate, not that a write landing on an onset is free. The range test itself saves once, after all the singing.
- **Container, not target.** This attributes; it doesn't prove margin on the owner's machine (track A protocol).

**Ruling.**
- **The gate is not at risk from the DB path on this evidence.** All 25 runs pass at p95 25.08, about 5 ms under the gate, and no condition differs from the control: 0–1 slow trials in 100 each, and the same median and mean within 0.3 ms. Worker start-up, repo UI, deferral and range-sized writes show no measurable pipeline cost.
- **The track A slow block stays unattributed.** The likeliest cause is machine state, not the DB worker, but that is unproven. The track A ruling's "the slow trials track the DB worker" is downgraded to "not reproduced; not attributed".
- **No fix and no decision change.** Nothing here supports deferring the DB open or changing renders, so none is made. The limit stays at 30 ms, with 20 trials, nearest-rank p95, the same probe, no retries and no warm-up trial (D11, D12).
- **Week 3 close-out:** this closes the track A follow-up. Nothing else about the close-out changes. It still needs the branch-head evidence (final review I-1): one D12 run of `npm run test:e2e` with the latency spec solo and last, with its p95 and `pipelineTrialsMs` in the PR. If that run fails, report it as it is, without re-running it to green. Then apply the track A procedure: an interleaved A/B against main, and the owner decides at parity.

**Open (none blocks Week 3):**
- **Margin on the target:** a latency run on the owner's machine, or on CI once GitHub Actions is available. Until then the margin is unproven.
- **Contention variant:** the same A0/b pairs under a controlled CPU load, or straight after the full e2e suite. Run it first if the margin rule triggers again (3 of 5 solo runs at ≥ 27.98), before any fix.
- **Overlapping writes:** a d variant whose writes cover most trials (back-to-back saves, or saves timed to onsets). Needed before any feature writes to the DB *while* live feedback runs (Week 4 exercises saving per item, Week 7 songs). The range test doesn't.
- **Render cost with data:** repeat a and b on Home with a range result and on the range test screen. Slow-device DB start-up that overlaps early trials is covered by the owner's-machine run.
