# ADR-0002: Live pitch engine (as built in Week 1)

- **Status:** Proposed. Task 11 adds the accuracy table and the latency report, then sets this to Accepted.
- **Date:** 2026-12-31
- **Spec:** §6.1 (live engine parameters), §10.5 (no allocation in the hot path), §11.2 (accuracy validation)

## Context

Spec §6.1 sets out the live pitch engine: pitchy (MPM), a 1024 window with a 2048 low mode, a 256 hop, clarity and RMS gates, a 3-frame median and an octave-jump guard. Building it in Week 1 (Tasks 4–6) turned up three things:

- pitchy's `findPitch` allocates on every call, which breaks §10.5;
- the first synthetic accuracy run found dropouts on low notes with vibrato;
- some details the spec leaves open needed rulings.

This ADR records the engine as built and every deviation from the spec.

## Decision

### Parameters as built

| Parameter | Value | Where |
|---|---|---|
| Normal window / hop | 1024 / 256 samples, at the device's native rate (no resampling) | `src/audio/pitch-core.ts` |
| Low-mode window | **1536** (spec: 2048). See D5. | `src/audio/pitch-core.ts` |
| Low-mode hysteresis | Enter after 3 consecutive qualifying frames below 110 Hz, once the ring holds a full low window. Exit on the first qualifying frame above 130 Hz. | `src/audio/pitch-core.ts` |
| Voicing gates | `clarity ≥ 0.90`, `rms ≥ noiseFloor + 12 dB`, 60 ≤ hz ≤ 1100 | `src/domain/pitch/engine.ts` |
| Octave guard | A jump of 12 ± 1 semitones from the last accepted note is held until it has lasted 4 frames (ruling T5-1) | `src/domain/pitch/engine.ts` |
| Smoothing | Median of the last 3 guard outputs on fractional MIDI (mean when only 2 are voiced) | `src/domain/pitch/engine.ts` |

The guard runs before the median. §6.1 lists median then guard. Guarding first keeps a short octave jump out of the median's input.

### D1: Our own allocation-free MPM over pitchy's `Autocorrelator` (ruling T4-1)

We use pitchy 4.1.0's allocation-free `Autocorrelator`. NSDF normalisation, key-maximum picking (k = 0.9) and parabolic refinement are our own port of pitchy's code, with every buffer preallocated.

- **Licence:** pitchy is **MIT**. Checked against `node_modules/pitchy/LICENSE` and its `package.json`. This corrects the spec's "permissive (ISC-style)". The MIT notice sits in the header of `pitch-core.ts` and in `THIRD_PARTY_NOTICES.md`.
- **Proof:** `tests/heap/pitch-core.heap.test.ts` (the `--expose-gc` project) asserts heap growth under 64 KB over 5,000 analyses. A negative control runs the same measurement on raw `findPitch`.
- **Fallback:** if accuracy ever regresses against pitchy, go back to pitchy and record the allocation cost.

### D2: Mode switching is clarity-gated; unvoiced tails keep low mode (ruling T4-2, confirmed after Task 6)

§6.1 says "tracked f0". We read that as qualifying frames only: clarity ≥ 0.90 and 60 ≤ hz ≤ 1100. A non-qualifying frame (null pitch, noise, the junk at a note's edge) resets the entry count and never exits low mode.

We reviewed the tail rule after Task 6 and kept it:

- low mode measures notes up to MIDI 47 correctly;
- the exit costs at most one frame;
- it avoids switching modes at every breath.

### D3: Two reused frame objects (ruling T4-4)

The analyser reuses one voiced and one unvoiced frame object. A single object whose `hz` can be null makes V8 box every double. The public `PitchFrame` type and the "copy to keep" contract are unchanged.

### D4: `blockStartTime: number` kept (ruling T4-5)

`process(input, blockStartTime, onFrame)` keeps the signature the plan specified, and the worklet passes `currentTime`.

- **Known limit:** boxing at the call site still allocates about 6 KB/s (measured by the implementer).
- **Test gap:** the heap test feeds 256-sample blocks with integer times, not the worklet's 128-sample blocks with a double `currentTime`.
- **If this proves wrong:** switch the interface to `blockStartFrame`.

### D5: Low-mode window 2048 → 1536 (deviation from §6.1; architect ruling after Task 6)

**Finding.** In the first accuracy run, vowel-a with ±60¢ vibrato missed RPA 0.90 in the clean, 30 dB and 20 dB cells, scoring 0.888–0.896. All the misses were dropouts at MIDI 40–47, the notes analysed in low mode. Three alternatives were measured:

- **Sub-harmonic hypothesis.** MPM does pick a period 2–3× too long (about 41 or 27 Hz at clarity ≈ 1.0), and the 60 Hz floor turns those frames into dropouts. But the sub-harmonic is a symptom. The 42.7 ms window smears the vibrato and pulls the true-period NSDF peak below 0.9. A long-lag peak, where the window barely overlaps its shifted copy, then wins.
- **Lag cap** at W/2 or at sr/60 (low mode only). It removed every sub-harmonic pick (463 → 0), but those frames then failed the clarity gate (144 → 602 clarity drops). RPA moved only from 0.8962 to 0.8965. **Rejected.**
  - The same cap in normal mode cost up to −0.002 on the 10 dB pink cells.
  - With a 1536 window it makes no measurable difference. **Not added.**
- **W/2 in both modes.** E2 and F2 never enter low mode and read an octave up on 176 of 176 frames. **Rejected.**
- **Start at the first positive zero crossing.** The key-maximum search already does this, so it changes nothing.

**Decision.** `LOW_WINDOW = 1536`. That is about 2 periods at the engine's 60 Hz floor: 1.92 at 48 kHz, 2.09 at 44.1 kHz. `RING_SIZE` stays 2048 because the ring mask needs a power of two. The analyser enters low mode once `buffered ≥ LOW_WINDOW`.

**Measured** with a scratch copy of the Task 6 harness, before (2048) → after (1536):

| Cell or group | Before | After |
|---|---|---|
| vib±60, clean | 0.8962 | 0.9856 |
| vib±60, 30 dB white / pink | 0.8951 / 0.8954 | 0.9851 / 0.9847 |
| vib±60, 20 dB white / pink | 0.8884 / 0.8890 | 0.9798 / 0.9807 |
| vib±30, 10 dB white / pink | 0.7053 / 0.8591 | 0.7502 / 0.9145 |
| vib±60, 10 dB white / pink | 0.4794 / 0.7592 | 0.4991 / 0.7832 |
| 10 dB cells without vibrato | 0.929–0.963 | 0.929–0.961 (−0.006 at most) |
| **Pooled clean** (gate ≥ 0.90) | 0.9795 | **0.9948** |
| **Pooled 10 dB** (gate ≥ 0.80) | 0.8798 | **0.8878** |

- Octave errors stay at 0 in every cell, and false alarms are unchanged.
- **Single notes started from silence** (MIDI 36–45, vowel-a, through the engine, 50 ms onset skip). Per-note RPA:

  | Vibrato | 2048 window, 48 / 44.1 kHz | 1536 window, 48 / 44.1 kHz |
  |---|---|---|
  | none | — | all 1.000 / all 1.000 |
  | ±30¢ | — | all 1.000 / all 1.000 |
  | ±45¢ | — | min 0.983 / min 0.881 (MIDI 38) |
  | ±60¢ | 0.42–0.58 / 0.37–0.53 | 0.76–1.00 / 0.64–0.96 |

  - At ±60¢, 1536 is a large improvement but not a full fix. Every remaining miss is a dropout. No voiced frame is off pitch and no note shows an octave error.
  - A low-mode lag cap does not change this, whether at sr/60 (40: 0.761 → 0.773) or at W/2 (it makes MIDI 36 at 48 kHz worse, 1.000 → 0.727). The true-period peak falls below clarity 0.90 at the points where the vibrato's pitch changes fastest. With harmonics up to F1 (about the 8th–9th at E2), a 12 ms lag lets that pitch change decorrelate the shifted copy.
  - Only a looser clarity gate plus a lag cap recovers it. With clarity 0.80 and a low-mode sr/60 cap, the lowest score is 0.988. Clarity 0.80 without the cap reaches only 0.700. That changes a §6.1 gate and is not adopted (see Consequences).
  - An earlier note in this ADR said "every frame within ±100¢". That came from a diagnostic that counted raw analyser frames regardless of clarity and ran with a lag cap. It was wrong, and is replaced by this table.

### D6: Accuracy harness amendments (rulings T6-1, T6-2)

The harness design follows ruling T6-1:

- one continuous ascending stream per condition;
- noise added per note, relative to that note's RMS;
- only the first 50 ms after each onset skipped;
- gates pooled per group, frame-weighted.

On top of that:

- **T6-2:** the 44.1 kHz cells are also gated on their own, pooled per group. This is stricter, not looser, and it protects Review Focus 2.
- **After D5:** every clean-group cell must also reach RPA ≥ 0.90 on its own (stricter).
- **New test** `tests/accuracy/low-male-vibrato.test.ts`, at 48 and 44.1 kHz. Each note is vowel-a at 5.5 Hz vibrato, MIDI 36–47, started from silence through a fresh analyser and engine, with the first 50 ms after onset skipped.
  - **Mode:** low mode engages if and only if the note's vibrato trough is below 110 Hz (MIDI ≤ 45). MIDI 46–47 never dip below 110 Hz, stay in normal mode, and score RPA 1.0. That is correct hysteresis.
  - **±30¢, every note:** RPA ≥ 0.90 and 0 octave errors. Measured: all 1.000.
  - **±60¢, every note:**
    - 0 octave errors;
    - every voiced output frame within ±50¢ of the truth (no wrong notes shown);
    - RPA ≥ 0.60. This is a regression guard set below the measured lowest score of 0.644, not an acceptance gate; it documents the known limit.

No gate was loosened.

## Consequences

- **Latency:** the low-mode window delay falls from 21.3 to 16 ms, which helps the §10 budget.
- **Frame time:** `t` jumps back when the analyser enters low mode. Before D5 the jump was 512 samples (10.7 ms); now it is (1536 − 1024)/2 = 256 samples (5.3 ms), with a matching jump forward on exit. Consumers such as the Task 8 pitch line must draw in arrival order, or clamp `t` so it never decreases.
- **Known limit: wide vibrato on low notes.**
  - Started from silence, notes in the C2–A2 range (MIDI 36–45) with ±60¢ vibrato drop 0–36% of frames. The worst case is 44.1 kHz around MIDI 38–40.
  - The learner sees gaps in the pitch line, never a wrong note.
  - ±30¢ is unaffected; ±60¢ is a wide, trained vibrato.
  - Revisit with real-data runs. The candidate fix is clarity 0.80 in low mode plus a low-mode lag cap at sr/60, which needs measuring for false alarms in real rooms. The fallback is pYIN.
- **Known limit: vibrato at 10 dB SNR.**
  - At 10 dB SNR in white noise, the NSDF peak tops out at about S/(S+N) ≈ 0.91, so vibrato smear pushes many frames under the 0.90 clarity gate.
  - The pitch is right whenever a frame is voiced; these are dropouts, not off-pitch readings.
  - Open per-cell misses after D5 (the 10 dB gate is 0.80): vib±30 white **0.75**, vib±60 white **0.50**, vib±60 pink **0.78**.
  - The pooled 10 dB gate passes. We are not loosening the clarity gate now. Revisit it with the vocadito and owner-recording runs (§11.2), with pYIN as the fallback.
- **Deferred, carried from Task 5:** `accepted` survives a long silence, so a new note an octave away from the last one shows the old note for about 3 frames. Alternating octaves share one pending run.

## Evidence

- **Accuracy table:** TODO (Task 11). Re-run `npx vitest run tests/accuracy --silent=false` after the D5 change and paste the per-cell and pooled tables here.
- **Latency report:** TODO (Task 11). p95 voice-to-screen on desktop Chrome, spec §10.
- **Heap test:** `tests/heap/pitch-core.heap.test.ts`.
- **Rulings:** T4-1 to T4-5, T5-1, T6-1 and T6-2 in `.superpowers/sdd/2026-12-30-week-1-foundations/progress.md`. The Task 6 report sits in the same folder as `task-6-report.md`.
