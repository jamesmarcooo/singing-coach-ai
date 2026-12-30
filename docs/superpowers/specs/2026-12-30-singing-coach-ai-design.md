# Singing Coach AI — MVP Development Spec

| | |
|---|---|
| **Status** | Draft for review (PR) |
| **Date** | 2026-12-30 |
| **Authors** | Product trio: 🏗️ Solution Architect · 💻 Senior Developer · 🎤 Voice Coach |
| **Decided in** | A grilling session with the owner (3 rounds, all branches closed); decisions are listed in §0 |
| **Next step** | Turn this spec into an implementation plan (`docs/superpowers/plans/`) with the superpowers `writing-plans` skill |

---

## 0. Decisions and assumptions

### 0.1 Decisions made with the owner (binding for the MVP)

| # | Decision |
|---|---|
| D1 | **A personal tool for one user**, the owner: male, born 1999, Philippines, believes he is "tone deaf". No accounts, no multi-user features. |
| D2 | **A desktop/laptop browser website.** The phone layout must work but gets no special optimisation. |
| D3 | **Open source, MIT licence.** No GPL code is copied in (Performous is reference only). |
| D4 | **No backend.** A static site (GitHub Pages or `npm run dev`). Nothing to host, nothing to pay for except the owner's own LLM usage. |
| D5 | **Data stays in the browser:** SQLite in WebAssembly (`@sqlite.org/sqlite-wasm`, OPFS "SAH pool" storage, in a Web Worker, typed queries with Kysely). One-click `.sqlite` export, weekly backup reminder. If the week-1 spike fails, fall back to IndexedDB (Dexie) behind the same repository interface. |
| D6 | **Coaching-summary LLM:** Claude called directly from the browser with the owner's own API key stored locally; switchable to a local **Ollama** model; a built-in **template** summariser always works offline. **Only numeric session stats are sent. Never audio.** |
| D7 | **Song audio:** (a) a local audio file plus an imported UltraStar chart, and (b) a YouTube embed with a chart. The repo ships **no** audio, charts or lyrics. Charts come from the owner (e.g. generated offline with UltraSinger). |
| D8 | **Transposition:** local audio is pitch-shifted in the browser by up to ±5 semitones (signalsmith-stretch). YouTube cannot be shifted, so it is original key only, or a user-supplied lower/higher-key karaoke upload with a declared key offset. |
| D9 | **Song catalog:** about 200 songs, **metadata only**, kept in the repo and open to contributions. Ranges are marked `estimated` until replaced by a value computed from an imported chart (`chart`) or hand-checked (`verified`). |
| D10 | **Voice fit is learned:** it starts from the range test, then updates from note-level accuracy in every exercise and song. Voice fit is a **hard filter**; taste only **ranks**. Stretch goals go at most +2 semitones above the comfortable top. Estimated ranges need a 2-semitone safety margin. |
| D11 | **Taste is discovered in the app:** a skippable 20-song onboarding rating round plus implicit signals (practised, finished, skipped, replayed) and 👍/👎. Cold-start prior: Filipino and US karaoke staples from 2005–2020. |
| D12 | **Practice rhythm:** about 15 min/day, 4–5 days/week. A session is a 3-min warm-up, about 10 min of training and an optional song. Soft daily cap of about 25 min of singing. |
| D13 | **Feedback language:** plain English by default, with a Taglish toggle. |
| D14 | **Headphones are required for song practice**, optional for exercises (the mic is muted while the reference tone plays). |
| D15 | **Team and time:** the owner, solo with Claude Code, TypeScript, about 15–20 h/week for 8 weeks. **Must:** range test, pitch and ear training, coaching summary. **Should:** recommender, then song practice. |
| D16 | **Stack:** Vite + React + TypeScript; pitchy (McLeod Pitch Method) in an AudioWorklet for live pitch; CREPE-tiny as a later option for offline re-analysis. |

### 0.2 Working assumptions (change any of these freely)

- A1. The main browser is desktop Chrome or Edge. Firefox is supported. Safari is "best effort" (see Risks).
- A2. The mic is the laptop's built-in mic or a wired headset. Bluetooth headsets are supported but warned about (latency, and 16 kHz HFP audio).
- A3. "Tone deaf" is treated as a belief to test, not a fact. Only a small share of people have congenital amusia (figures of roughly 1.5–4% are commonly cited). Most adults who think they are tone deaf have an untrained voice–ear link, which practice improves.
- A4. The app is a practice tool, not a medical or diagnostic device.

---

## 1. Executive summary

> **🏗️ Solution Architect**

Singing Coach AI is a **local-first, static web app** that turns a laptop browser into a patient personal vocal coach for an adult beginner. It does five things:

1. **Finds the voice.** A guided range test (sirens plus sustained notes) measures full range, comfortable range (tessitura) and a *likely* voice type.
2. **Trains pitch.** Live feedback (a little high, a little low, right on) against target notes on a scrolling pitch line, plus ear-training drills, organised in levels L0–L5.
3. **Practises songs.** The owner's own audio or a YouTube embed, with a note-by-note pitch guide from an UltraStar chart, scoring, and transposition into the owner's key.
4. **Recommends karaoke songs** that fit the voice, ranked by discovered taste, with a generation and region prior for Filipino (OPM) and US karaoke staples. They are bucketed into *easy wins*, *on level* and *stretch goals*.
5. **Writes a coaching summary** after each session: specific, encouraging, one focus at a time. It comes from Claude, a local Ollama model, or a deterministic template.

**Architecture in one sentence:** everything (audio capture, DSP, scoring, recommender, storage) runs in the browser. Audio never leaves the device. The only network calls are (a) static assets, (b) YouTube embeds the user chooses to play, and (c) an optional HTTPS call to the LLM carrying a small JSON of session numbers.

**Key technical bets:**

| Bet | Why | Risk control |
|---|---|---|
| pitchy (MPM) in an AudioWorklet | Fast enough for a p95 latency of 60 ms or less from voice to screen on a laptop. A permissive licence. Accurate on monophonic voice. | Accuracy harness in week 1 (§11). CREPE-tiny as a later upgrade for offline re-analysis. |
| SQLite-wasm on the OPFS SAH pool | Relational queries for stats and the recommender; a single-file backup. | Day-one spike next to a YouTube iframe on GitHub Pages; Dexie fallback behind the same interface. |
| No backend, bring-your-own key | Zero ops and zero hosting cost; privacy by construction. | Key stored locally, a strict CSP, a recommended spend-limited key, and a template fallback. |
| Charts are user-supplied | Avoids copyright exposure for lyrics and audio. | UltraSinger guide in the docs; the recommender works from metadata only. |

**Cost:** hosting is $0. LLM cost with the default model is about $0.03 per summary, so under $1/month at the planned practice rhythm (§6.6). Ollama or the template costs $0.

**Success after 8 weeks (owner-centred):**
- Pitch-match hit rate (within ±50 cents, any octave) goes from the week-0 baseline to **≥ 80%** on notes inside the comfortable range.
- The owner completes **≥ 24 sessions** (about 3/week) and keeps using the app because it feels encouraging, not judgemental.
- At least **3 recommended "easy win" songs** sung with a score of 70 or more.

---

## 2. User personas and core user journeys

> **🎤 Voice Coach** (personas, emotional design) **+ 🏗️ Solution Architect** (journeys mapped to components)

### 2.1 Primary persona: "The Owner"

| | |
|---|---|
| Who | Male, born 1999 (age 27), Philippines. Sings at videoke with friends but feels embarrassed; believes he is tone deaf. |
| Languages | English and Filipino. Open to OPM and US karaoke staples. |
| Goal | Sing a few songs confidently at karaoke; stop being "the one who's off-key". |
| Fears | Being judged, sounding bad, damaging his voice, wasting time on a tool that just says "wrong". |
| Context | Laptop at home, often in the evening. The room may have a fan, aircon, traffic or family TV. Wired or Bluetooth earphones. |
| Time | About 15 min/day, 4–5 days/week. |

**🎤 Coach's notes on this persona.**
- Adults who call themselves "tone deaf" usually *hear* pitch differences fine. What's missing is the link between hearing and producing the note: the voice isn't calibrated yet.
- The first two sessions are the riskiest. If they feel like a test he is failing, he quits. Early wins must be engineered:
  - start in his speaking pitch range;
  - accept octave-equivalent matches;
  - use wide tolerances;
  - praise effort and process.
- He is a baritone-range male in all likelihood, so reference tones must be generated **in his octave** (around A2–A3). Never a female or piano-middle-C register that he would have to "find".

### 2.2 Secondary persona: "Future contributor" (open-source)

A developer or singer who clones the repo, runs it locally, and contributes song metadata or exercises. Needs: a clear README, a catalog CSV schema, `npm run dev`, and no secrets required.

### 2.3 Core journeys

| # | Journey | Steps | Components |
|---|---|---|---|
| J1 | **First run** (about 6 min) | Welcome and promise ("we'll find *your* notes, not judge them") → headphones/mic check (noise floor, levels, AGC off) → 3-min guided warm-up → **pitch-match baseline** (5 tones in his octave, sing back) → **higher/lower listening check** (staircase) → result framed positively ("You can hear pitch differences as small as X. That's the hard part, and you have it.") → optional taste rating round (≤ 2 min, skippable) | Onboarding UI, AudioEngine, ToneGenerator, BaselineScreen, TasteOnboarding, DB |
| J2 | **Range test** (about 5 min, on the first or second session) | Warm-up gate → speaking-pitch probe ("count 1–5") → low-to-high siren on "oo" ×2 → high-to-low siren ×2 → sustained notes stepping out from the speaking pitch, by semitone, up and down, stopping on strain signals or "that's enough" → results: full range, comfortable range, likely voice type (with confidence and a caveat) | RangeTest, PitchEngine, VoiceModel, RangeViz |
| J3 | **Daily training session** (about 15 min) | "Today's plan" (from the progression engine) → warm-up (3 min) → 3–4 exercises at the current level with live pitch line → optional song or easy win → **coaching summary** → rest reminder | SessionPlanner, ExerciseRunner, ProgressionEngine, CoachSummary |
| J4 | **Song practice** | Pick a song (from recommendations or the library) → attach a source (local file plus chart, or YouTube plus chart) → choose transposition (suggested key pre-selected) → latency calibration (first time) → sing with scrolling note lanes and lyrics from the chart → per-line feedback → score and replay of trouble spots → summary | SongLibrary, ChartImporter, Player (local / YouTube), PitchShifter, Scorer |
| J5 | **Get recommendations** | Open "Songs for you" → see three buckets (Easy wins / On your level / Stretch goals), each card with a fit badge, taste reason, suggested key and source availability → 👍/👎/"sang it" → the list adapts | Recommender, VoiceModel, TasteModel, Catalog |
| J6 | **Progress review** | Weekly view: hit-rate trend, steadiness trend, per-note accuracy map ("solid A2–C4, getting there D4–E4"), streak, level, and comparison with the week-0 baseline | ProgressDashboard, Stats queries |
| J7 | **Backup and restore** | Weekly reminder → "Export backup" (`.sqlite` file) → on a new browser, "Import backup" | DB worker, BackupService |
| J8 | **Settings** | LLM provider (Claude / Ollama / Template), API key, model, language (English / Taglish), tolerance preset, reference-tone timbre, input device, latency offset | Settings, ProviderRegistry |

---

## 3. Learning design

> **🎤 Voice Coach** (owner of this section; the engineers implement it as data, not hard-coded logic)

### 3.1 Teaching principles

1. **Ear first, then voice, then songs.** Hear the note, find it with a slide, then land it directly.
2. **Success rate around 70–85%.** Below that the learner disengages; above it they're bored. The progression engine targets this band.
3. **One focus at a time.** Feedback names *one* thing to try next, never a list of faults.
4. **Octave equivalence early.** Through level L2, a match in any octave counts. The goal is pitch *class*, not register.
5. **Short, frequent and rested.** 15 minutes daily beats an hour on Sunday.
6. **Process praise.** Praise strategies ("you slid into that note and caught it") over talent ("you're a natural").

### 3.2 Exercise library (MVP)

All exercises are defined as **data** (`src/domain/exercises/*.json`): target notes are relative to the owner's comfortable range, which is parameterised by `rootMidi`. That way they auto-fit his voice.

| ID | Name | Type | What happens | Level | Success metric |
|---|---|---|---|---|---|
| W1 | Lip trill / "brrr" sirens | Warm-up | Gentle slides over the middle of the range, no scoring, just a pitch line for fun | all | completion |
| W2 | Humming glides ("mm" / "ng") | Warm-up | 5-note up-and-down hum, 1-3-5-3-1 pattern | all | completion |
| W3 | Straw phonation (optional) | Warm-up | SOVT through a straw: slides and short tunes. Shown as an instruction card plus pitch line. | all | completion |
| W4 | Yawn-sigh | Warm-up / cool-down | Descending sigh from comfortable high to low | all | completion |
| P1 | **Find your note** | Pitch match | App plays a tone in the speaking range → user hums or sings "ah" → the pitch line shows a target band. Any octave counts. | L0 | voiced frames within ±100 cents for ≥ 0.5 s |
| P2 | **Slide to the note** | Pitch match | Start anywhere, slide until the line turns green, then hold | L0–L1 | lands within ±50 cents within 3 s, holds 1 s |
| P3 | **Land it** | Pitch match | Sing the tone directly with no slide; scored on the first 300 ms after onset | L1–L2 | onset within ±50 cents |
| P4 | **Hold steady** | Stability | Hold a note 3 s (L2) or 5 s (L3) | L2–L3 | mean within ±30 cents, σ ≤ 25 cents |
| P5 | **Step up, step down** | Movement | Two notes a whole step apart, then a half step | L2–L3 | both notes hit |
| P6 | **5-note scale** | Movement | Do-re-mi-fa-sol-fa-mi-re-do on "la" | L3 | ≥ 7/9 notes hit |
| P7 | **Jumps** | Intervals | Sing intervals from a root in the order: P5, P4, M3, m3, M6, octave | L3–L4 | target note hit |
| P8 | **Arpeggio** | Movement | 1-3-5-8-5-3-1 | L4 | ≥ 6/7 notes hit |
| P9 | **Tiny tunes** | Melody | Public-domain melodies charted in the app: "Twinkle Twinkle", "Happy Birthday" (PD in the US since 2016), and the Filipino folk songs "Bahay Kubo" and "Leron Leron Sinta" | L4 | line score ≥ 70 |
| E1 | **Higher or lower?** | Ear training | Two tones; which is higher? Adaptive staircase from 200 to 10 cents | L0+ | threshold estimate |
| E2 | **Same or different?** | Ear training | Two tones; same pitch? | L0–L1 | ≥ 80% correct |
| E3 | **Echo** | Pitch memory | Hear a 2–4 note pattern, sing it back | L2+ | notes hit in order |
| E4 | **Name that jump** (Could) | Interval ID | Identify an interval using song anchors ("the first two notes of …") | L3+ | ≥ 70% correct |
| S1 | **Song practice** | Songs | Chart-based singing (§7, §10) | L2+ (L0+ in "just for fun" mode) | song score |

**🎤 Coach challenge to 💻 Dev:** reference tones must not be pure sine waves alone. Beginners match a voice-like timbre more easily. Use a soft sawtooth or triangle through a low-pass filter with gentle vibrato off, plus an optional "sung 'ah'" sample. Let the owner pick in Settings.

**💻 Dev response:** WebAudio oscillators (triangle plus a filtered sawtooth mix) cover this with zero assets. A recorded "ah" sample set is a Could (we'd need to record our own to keep it MIT/CC0).

### 3.3 Progression levels

| Level | Name | Unlock criteria (all must hold across **≥ 3 sessions on ≥ 2 different days**) | Tolerance used |
|---|---|---|---|
| L0 | Finding your voice | (start) | ±100 cents, any octave |
| L1 | Matching | P1 ≥ 80% success; E2 ≥ 80% | ±50 cents, any octave |
| L2 | Steady | P2/P3 ≥ 75%; first holds | ±50 cents, any octave |
| L3 | Moving | P4 σ ≤ 25 cents on ≥ 70% of holds; P5 ≥ 75% | ±40 cents, correct octave preferred (octave error is a "nudge", not a miss) |
| L4 | Melodies | P6 ≥ 7/9 on ≥ 70% of tries; P7 up to P5 ≥ 70% | ±35 cents, correct octave |
| L5 | Songs | P8 ≥ 6/7; P9 line score ≥ 70 | ±30 cents (song scoring uses its own curve, §6.4) |

Rules:
- **Never demote visibly.** If performance drops for 2 sessions, the planner quietly mixes in more lower-level review ("Let's revisit an old friend").
- **Hit rate target 70–85%:** if the session hit rate is above 90%, the planner raises difficulty within the level (shorter slides, tighter tolerance by 5 cents, wider intervals). Below 60%, it lowers it.
- **Song practice is available from day 1 in "just for fun" mode** (no score shown, just the pitch line). The Coach insists songs are the motivation; scores are hidden until L2.

### 3.4 Feedback wording rules (for UI microcopy, the template summariser and the LLM prompt)

| Rule | ✅ Do | ❌ Don't |
|---|---|---|
| Plain words first, jargon optional | "A little high, come down slightly" | "You're 32 cents sharp" (show cents only in Advanced view) |
| Name what went right first | "Your low notes were rock solid today: 9 of 10." | Opening with a problem |
| One focus, one action | "Next: on long notes, keep the air flowing to the end. Try P4 'Hold steady' at 3 s." | A list of 5 issues |
| Specific and measured | "You went flat on notes above D4, about a quarter-step." | "Your pitch was off." |
| Effort and process praise | "Sliding into notes is working for you." | "You're so talented!" / "Perfect!!!" every time |
| Normalise struggle | "High notes take the longest for everyone. You're building it." | "That was bad." |
| Never use labels | — | "tone deaf", "bad", "wrong", "terrible", "failure", "can't sing" |
| Body cues, not blame | "Try more breath support: a slow breath into your belly before the phrase." | "You ran out of breath because you didn't prepare." |
| Taglish mode keeps the same rules | "Medyo flat ka sa mataas na notes, try more breath support." | Mocking or slang that belittles |

Live-feedback colours:
- **green** = on target (inside tolerance);
- **amber** = close (tolerance to 2× tolerance), with an arrow ↑/↓;
- **soft blue** = far, "find it with a slide".

**Never red.** Red reads as failure to beginners.

### 3.5 Vocal health rules (enforced in code, not just written down)

| # | Rule | Implementation |
|---|---|---|
| H1 | Warm-up before training | The session planner always starts with ≥ 2 min of W-exercises. "Skip warm-up" is allowed but asks once: "Voices like a warm-up. Skip anyway?" |
| H2 | Range test only after a warm-up | Hard gate: the range test is locked until a warm-up has been completed in the last 30 min. |
| H3 | Never push the top | Range test sustains stop climbing after (a) 2 failed attempts at a note, (b) a strain heuristic fires, or (c) the user taps "That's enough". Copy: "Stop when it starts to feel like effort." |
| H4 | Session cap | Soft cap: after 20 min of *voiced* singing time in a session, suggest a break. After 25 min/day: "Great work today. Your voice recovers best with rest." Override is allowed. |
| H5 | Strain heuristic (honest proxy) | Flag when, at the top 3 semitones of the current range, **loudness rises while pitch stability falls** (RMS up ≥ 6 dB versus the session median and σ above 40 cents), or after ≥ 3 consecutive failed attempts at the same high note. The app says "Let's ease off the high notes for today", never "you're straining". |
| H6 | Cool-down | Optional W4 at the end of each session; recommended after any range test. |
| H7 | Pain or hoarseness | The summary and Help page include: "If singing hurts, stop. Hoarseness that lasts more than 2 weeks is worth checking with a doctor (ENT)." The app never gives medical advice beyond this. |
| H8 | Hydration and rest tips | A rotating tips card. Not nagging (at most once per session). |
| H9 | No forced loudness | Scoring never rewards volume. Quiet but in-tune is full marks. |

**🎤 Coach challenge to 🏗️ Architect:** we cannot actually detect vocal strain from a laptop mic. **🏗️ Architect agrees.** H5 is a conservative *proxy* that can only make the app back off, never push. It is documented as such, and its threshold errs toward false positives.

---

## 4. Feature requirements (MoSCoW) with acceptance criteria

> **🏗️ Architect** (scope and priority) · **💻 Dev** (testable criteria) · **🎤 Coach** (learning-quality criteria)

Priorities follow D15: **Must** = the 8-week MVP core; **Should** = in the MVP if the schedule holds (planned for weeks 6–7); **Could** = after the MVP; **Won't** = explicitly out of scope.

### 4.1 Must

| ID | Requirement | Acceptance criteria |
|---|---|---|
| M1 | **Mic setup and audio check** | Requests the mic with `echoCancellation`, `noiseSuppression` and `autoGainControl` all **false**. Shows a live level meter. Measures the noise floor over 2 s. Warns if the noise floor is above −45 dBFS ("noisy room, headphones and a quieter spot help"). Remembers the device. |
| M2 | **Live pitch engine** | Emits a pitch frame every 5.3 ms (hop 256 @ 48 kHz) with `{t, hz, midi, cents, clarity, rms}`. **p95 voice-to-pixel latency ≤ 60 ms** on desktop Chrome (§10). Raw pitch accuracy ≥ 90% within ±50 cents on the clean test set, and ≥ 80% at 10 dB SNR (§11). |
| M3 | **Pitch line visualisation** | A canvas scrolling at 60 fps: target lanes, the user's pitch trace, note names in the owner's chosen notation (C D E or do re mi). Colours per §3.4. Stays at 60 fps with 10 s of history. |
| M4 | **Tone generator** | Plays reference notes in the owner's octave with a selectable timbre. The mic is gated (frames ignored) while the tone plays, plus 80 ms. |
| M5 | **Warm-up flow** | W1–W4 as guided cards with timer and pitch line. Completion is recorded. Health rules H1, H2 and H6 are enforced. |
| M6 | **Baseline screening** | 5-tone pitch-match baseline plus E1 staircase. Stores the baseline. Results are worded per §3.4 (🎤 Coach signs off on the copy). |
| M7 | **Vocal range test** | Sirens (2 up, 2 down) and stepped sustains. Outputs: full range (lowest and highest stable note, ≥ 300 ms, clarity ≥ 0.9), comfortable range (§6.2), likely voice type with a confidence label. Stops per H3. Repeatable; history is kept. |
| M8 | **Range visualisation** | A piano-keyboard strip showing full range (light), comfortable range (solid), and the per-note accuracy heatmap once data exists. (Built in-house; vocal-range-viewer has no licence, so ideas only.) |
| M9 | **Exercise runner** | Runs exercises defined as data (§3.2), with live feedback, per-attempt scoring and attempt storage. Exercises P1–P6 and E1–E3 are implemented. |
| M10 | **Progression engine** | Levels L0–L5 with unlock rules (§3.3). Adaptive difficulty targets a 70–85% hit rate. No visible demotion. A "Today's plan" generator. |
| M11 | **Session tracking and progress** | Sessions, attempts, per-semitone note statistics and pitch traces are stored. A progress view shows: hit-rate trend, steadiness trend, per-note heatmap, level, streak, and comparison with the baseline. |
| M12 | **Coaching summary** | After each session, a summary (≤ 120 words, English or Taglish) with: 1–2 wins, one focus plus a drill, and a next-session hint. Providers: Template (default when no key is set), Claude, Ollama. Guardrails per §6.6. The summary appears in ≤ 8 s with Claude and instantly with the template. |
| M13 | **Local persistence and backup** | SQLite-wasm in a worker (or the Dexie fallback). Data survives reloads and browser restarts. `navigator.storage.persist()` is requested. Export and import of a `.sqlite` file. Weekly reminder. A schema migration runner. |
| M14 | **Privacy guarantees** | No analytics, no third-party scripts except the YouTube IFrame API when the user opts in. A network panel in Settings lists every external call made. Audio is never uploaded (verified by an e2e test that asserts no request body contains audio data). |
| M15 | **Settings** | Provider, key, model, language, notation, tolerance preset (Gentle / Standard / Strict), timbre, device, latency offset, delete-all-data. |

### 4.2 Should

| ID | Requirement | Acceptance criteria |
|---|---|---|
| S1 | **Song catalog (metadata)** | `data/catalog/songs.csv` (§7.2 schema) with about 200 songs at launch (target: about 50% OPM / Filipino-language, about 50% US/English, plus some OPM in English). It validates against a schema in CI. No lyrics, audio or chart content. |
| S2 | **Taste onboarding** | 20 songs chosen to cover decades × language × genre. Three buttons: Know it & like it / Know it, not for me / Don't know it. Takes ≤ 2 min, skippable, re-runnable. |
| S3 | **Recommender** | Three buckets (3 easy wins, 3 on level, 1–2 stretch). **Never** recommends a non-stretch song whose transposed melody leaves the comfortable range (property-tested). Each card shows a fit reason, a taste reason, the suggested key and the source options. 👍/👎 updates the ranking on the next refresh. |
| S4 | **UltraStar chart import** | Parses `.txt` UltraStar charts: headers `#TITLE #ARTIST #BPM #GAP #MP3 #VIDEO`, normal, golden, freestyle and rap notes, line breaks, and duet `P1/P2` (P1 only). Computes the melody range and **writes it back to the catalog row as `range_source = chart`**. Malformed lines are reported, not fatal. |
| S5 | **Local-audio song practice** | Load an mp3, m4a, ogg or wav file (it stays local). Play it with the chart scrolling. Pitch-shift up to ±5 semitones in real time. Score per note, line and song (§6.4). Highlight trouble spots for replay. |
| S6 | **YouTube song practice** | Paste a YouTube URL and choose a chart. The IFrame Player is synced via `getCurrentTime()` with drift correction (≤ 50 ms). Declared key offset field. Headphones are required (a confirmation prompt appears). The player stays visible (YouTube API policy). |
| S7 | **Latency calibration** | A one-time "clap/sing on the beat" calibration for song mode; manual offset slider. Stored per output device. |
| S8 | **Learned voice fit** | Per-semitone posterior (§6.2) updated from exercises and songs. Comfortable range is re-derived after each session. The recommender uses it. |

### 4.3 Could (post-MVP)

| ID | Idea |
|---|---|
| C1 | CREPE-tiny (TF.js) offline re-analysis of recorded traces for more accurate summaries and per-note stats |
| C2 | In-browser chart drafting from an isolated vocal stem with Basic Pitch (Apache-2.0); the user corrects it in a mini chart editor |
| C3 | E4 interval naming with song anchors |
| C4 | Recorded "ah" reference timbre (self-recorded, CC0) |
| C5 | Optional backup to a user-chosen folder (File System Access API, Chrome/Edge) |
| C6 | Vibrato detection and feedback (L5+) |
| C7 | Duet charts (P2) and harmony practice |
| C8 | Sharing a summary card image (no audio) |

### 4.4 Won't (MVP)

- Accounts, cloud sync, multi-user, social features.
- Hosting, redistributing or scraping songs, lyrics, charts or audio.
- Server-side processing of any kind (including UltraSinger as a service).
- Native mobile apps.
- Medical or diagnostic claims.

---

## 5. System architecture

> **🏗️ Solution Architect**

### 5.1 Component diagram

```mermaid
flowchart LR
  subgraph Browser["Browser — everything runs here"]
    direction LR
    Mic["Microphone<br/>getUserMedia (EC/NS/AGC off)"] --> AW["AudioWorklet<br/>ring buffer + pitchy MPM"]
    AW -- "PitchFrame every 5.3 ms" --> PE["Pitch Engine<br/>gate · smoothing · cents"]
    PE --> VIZ["Pitch Line Canvas<br/>(React + canvas)"]
    TG["Tone Generator<br/>WebAudio oscillators"] --> OUT["Headphones / speakers"]
    TG -. "mute mic while tone plays" .-> PE
    PE --> EXR["Exercise Runner"]
    PE --> SCR["Song Scorer"]
    LA["Local audio file"] --> PSH["Pitch Shifter<br/>signalsmith-stretch"] --> OUT
    YTP["YouTube IFrame Player"] --> OUT
    YTP -- "currentTime" --> SCR
    CHI["Chart Importer<br/>UltraStar .txt"] --> SCR
    EXR --> AGG["Stats Aggregator"]
    SCR --> AGG
    AGG --> VM["Voice Model<br/>per-semitone posterior"]
    AGG --> PRG["Progression Engine"]
    VM --> REC["Recommender"]
    CAT["Song Catalog<br/>metadata only"] --> REC
    TM["Taste Model"] --> REC
    AGG --> CS["Coach Summary<br/>provider interface"]
    DB[("SQLite-wasm in Worker<br/>OPFS SAH pool")]
    AGG --- DB
    VM --- DB
    TM --- DB
    PRG --- DB
    CS --- DB
    DB --> BAK["Backup<br/>export/import .sqlite"]
  end
  CS -- "HTTPS: session stats JSON only" --> CLAUDE["Anthropic API"]
  CS -- "localhost: stats JSON" --> OLL["Ollama (local)"]
  YTP <-- "video stream (opt-in)" --> YT[("youtube.com")]
  subgraph PC["Owner's PC (offline, optional)"]
    US["UltraSinger CLI<br/>audio → UltraStar .txt"]
  end
  US -. "file import" .-> CHI
```

### 5.2 Main data flows

**Live exercise loop** (hot path; must stay under the latency budget):
```
mic → AudioWorklet (48 kHz, 128-sample quanta → 1024-sample window, hop 256)
    → pitchy.findPitch() → {hz, clarity} + RMS
    → postMessage(PitchFrame) → PitchEngine (noise gate, clarity gate, 3-frame median, cents vs target)
    → requestAnimationFrame → canvas draw
```

**Session close:**
```
attempts[] → StatsAggregator → note_stats upsert + session row
           → ProgressionEngine (unlock check) → VoiceModel update
           → SessionStats JSON (≈ 1 KB, numbers only) → CoachProvider → summary row
```

**Recommendation refresh:**
```
VoiceModel.comfortableRange + catalog rows + taste weights
  → filter (fit, per D10) → choose best transposition per song/source
  → score & bucket → explanations → UI
```

### 5.3 On-device vs. cloud split

| Data / processing | Where | Leaves device? |
|---|---|---|
| Raw mic audio | AudioWorklet memory only, never stored as audio | **Never** |
| Pitch traces (f0, clarity, rms per frame) | SQLite (compressed blobs) | Only inside the user's own backup file |
| Exercise and song scores, note stats, levels | SQLite | Only in the backup file |
| Taste ratings, recommendation history | SQLite | Only in the backup file |
| Song catalog | Static JSON built from `data/catalog/songs.csv` | Downloaded *from* GitHub Pages; nothing sent back |
| Local song audio | `File` object in memory → AudioBuffer | **Never** |
| Charts (UltraStar `.txt`, which contain lyrics) | SQLite (user-imported) | **Never**; also git-ignored if put in the repo folder |
| YouTube playback | YouTube iframe | YouTube sees that the video was played (standard embed). Use `youtube-nocookie.com`. |
| Coaching summary input | `SessionStats` JSON (numbers, note names, exercise IDs, level, language) | **Yes, if the Claude provider is selected:** sent over HTTPS to `api.anthropic.com`. Ollama: localhost only. Template: nothing. |
| API key | SQLite `settings` table (local) | Sent only to `api.anthropic.com` in the `x-api-key` header |

**Example of exactly what leaves the device** (shown verbatim in Settings → Privacy, "What we send"):

```json
{
  "level": "L2",
  "language": "en",
  "duration_min": 14,
  "voiced_min": 9.5,
  "exercises": [
    {"id": "P3", "attempts": 12, "hit_rate": 0.75, "mean_abs_cents": 31, "trend_vs_last": "+8%"},
    {"id": "P4", "attempts": 6, "hit_rate": 0.5, "stability_sd_cents": 34}
  ],
  "by_region": [
    {"range": "A2–C4", "hit_rate": 0.88, "bias_cents": -4},
    {"range": "D4–E4", "hit_rate": 0.55, "bias_cents": -28, "note": "flat on long notes"}
  ],
  "health_flags": [],
  "streak_days": 4
}
```

### 5.4 Security and privacy posture

- **CSP:** `default-src 'self'`; `connect-src 'self' https://api.anthropic.com http://localhost:11434`; `frame-src https://www.youtube-nocookie.com`; `script-src 'self' https://www.youtube.com` (IFrame API, loaded only after opt-in); no inline scripts.
- **No third-party analytics.** No CDN fonts (fonts are self-hosted).
- **API-key risk:** any script on the origin can read the key, so the strict CSP and having no third-party code are the mitigations. The docs recommend creating the key in a dedicated Console workspace with a monthly spend limit.
- **COOP/COEP:** must **not** be required (they would break the YouTube embed, and GitHub Pages can't set headers). The SAH-pool choice exists for this (week-1 spike, §13).

### 5.5 Scalability

The app is single-user and local, so scalability means **data growth**. 15 min × 5 days × 52 weeks is about 65 h of sessions a year. Voiced pitch frames at about 190 frames/s, stored as `Float32 hz + Uint8 clarity + Int8 rms` and delta-compressed, come to under 30 MB/year. SQLite handles this trivially. Traces older than 90 days can be down-sampled to 20 frames/s (setting).

---

## 6. AI/ML components

> **🏗️ Architect** (model choices and why) **+ 💻 Dev** (algorithms and parameters)

### 6.1 Pitch detection

| Option | Licence | Latency | Accuracy (voice) | Verdict |
|---|---|---|---|---|
| **pitchy** (McLeod Pitch Method, JS) | permissive (ISC-style) | < 1 ms per 1024-sample frame | Good on clean monophonic voice; clarity score helps reject noise | **MVP live engine** |
| YIN / pYIN (own TS implementation) | — | similar | pYIN is better for voicing decisions but needs an HMM (more latency) | Fallback if MPM shows octave issues |
| **CREPE** (tiny/full, TF.js) | MIT | tiny model about 10–30 ms per frame on CPU, browser-dependent | State-of-the-art f0 on voice, robust to noise | **Could (C1):** offline re-analysis, not the live loop |
| **Spotify Basic Pitch** (TS port) | Apache-2.0 | Not real-time oriented; polyphonic note transcription | Good for *note events* | **Could (C2):** chart drafting from a vocal stem |
| SwiftF0 / other small models | check | — | — | Track; not needed for MVP |

**💻 Dev, live engine parameters:**
- Sample rate: the device's native rate (usually 48 kHz). No resampling in the hot path.
- Window: **1024 samples (21.3 ms)**, enough for at least 2 periods down to about 94 Hz (≈ F#2).
  - **Low mode:** when the tracked f0 is below 110 Hz for 3 frames, switch to a 2048 window (42.7 ms). Covers about 47 Hz, deep enough for any male voice.
  - Switch back up above 130 Hz (hysteresis).
- Hop: 256 samples (5.3 ms).
- Gates:
  - voiced if `clarity ≥ 0.90` and `rms ≥ noiseFloor + 12 dB`;
  - frames in 60–1100 Hz only.
- Smoothing: 3-frame median on MIDI value. Then octave-jump suppression: a jump of 1200 ± 100 cents that lasts fewer than 4 frames is rejected.
- Cents: `cents = 1200 · log2(hz / targetHz)`. For octave-equivalent scoring (L0–L2), `centsFolded = ((cents + 600) mod 1200) − 600`.
- Tone gating: frames are discarded while the tone generator is active plus 80 ms (speaker bleed).

### 6.2 Range, voice-type and voice-fit estimation

**Range test analysis (💻 Dev):**
1. Collect voiced frames from the sirens and sustains. Segment them into *stable notes*: runs ≥ 300 ms where the pitch stays within ±50 cents of its median.
2. **Full range** = [min, max] of stable-note medians. Ignore any value seen in only one run unless it is repeated.
3. **Comfortable range** = the widest contiguous semitone span where sustained attempts achieved **σ ≤ 30 cents, held ≥ 1.5 s, no strain flag**, with at least 2 successful sustains per semitone in the span. If the sustain data is thin, fall back to the full range shrunk by 3 semitones at each end.
4. **Speaking pitch** (from "count 1–5") anchors where sustains start and the reference-tone octave.

**Voice type (likely, never a label):**

| Type (male) | Typical comfortable range (approx.) |
|---|---|
| Bass | E2–E4 |
| Baritone | A2–A4 |
| Tenor | C3–C5 |

Classification picks the type whose band best overlaps the measured comfortable range: overlap score = |intersection| / |union|. It reports "likely baritone (medium confidence)" when the top score is above 0.6 and leads the next by more than 0.15, and otherwise "between baritone and tenor".

**🎤 Coach:** always add "Your range grows with training. This is today's snapshot." Voice type is only used for labelling and for choosing reference-tone octaves, never for gating content.

**Learned voice fit (D10) — per-semitone Beta posterior:**
- For each MIDI note *n*, keep `α_n, β_n` (hits, misses), `sumAbsCents_n`, `bias_n` (signed mean cents), `sd_n`, `lastSeen_n`.
- Prior: notes in the comfortable range get α = 3, β = 1. Full range minus comfortable gets α = 1, β = 2. Outside the range gets α = 0.5, β = 3.
- Update: each **scored note event** (exercise target or chart note ≥ 250 ms) adds a hit if note score ≥ 0.7, else a miss, to the nearest semitone. Weighted updates are fine (golden notes count ×1, not more).
- Decay: once a week, multiply α and β by 0.97 so the model follows improvement.
- **Learned comfortable range** = the widest contiguous span where posterior mean `α/(α+β) ≥ 0.70` and `α+β ≥ 6`. If this is narrower than the range-test comfortable range because of sparse data, use the range-test value for any note with `α+β < 6`.
- **Stretch ceiling** = learned comfortable top + 2 semitones (D10).

### 6.3 Song charting

| Path | What | Where | MVP? |
|---|---|---|---|
| **Import UltraStar `.txt`** | Community or self-made charts; time-aligned notes plus syllables | Browser (parser) | **Should (S4)** |
| **UltraSinger** (MIT) | Python CLI: separation (Demucs), transcription (Whisper), pitch (CREPE or similar) → UltraStar `.txt` (+ MIDI) | **The owner's PC**, run manually; never shipped or hosted | Documented in `docs/guides/make-a-chart-with-ultrasinger.md` |
| Basic Pitch on a vocal stem | Draft a chart from an isolated vocal → note events → editor | Browser | Could (C2) |
| Demucs in the browser | Vocal separation | — | **Won't (MVP):** model size and compute too heavy for a laptop browser |

**UltraStar format essentials (💻 Dev):**
- Header lines: `#KEY:value`.
- Note lines: `<type> <startBeat> <lengthBeats> <pitch> <syllable>`, where the type is `:` normal, `*` golden, `F` freestyle (not scored), `R`/`G` rap (not pitch-scored).
- `- <beat>` marks a line break; `E` marks the end.
- Time of a beat: `t = GAP/1000 + beat · 60 / (BPM · 4)` (BPM in the file is a quarter-beat value).
- **Pitch 0 = C4 (MIDI 60)**, so `midi = 60 + pitch`.
- ⚠️ Verify the beat/BPM convention and the pitch offset against allkaraoke's MIT parser before finalising; their parser is the reference implementation we port (with attribution).

### 6.4 Scoring algorithm

**Per frame** (song or melodic exercise), with target note *k* active at time *t*:
```
e   = |cents(f0(t + latencyComp), target_k)|        // octave-folded if level ≤ L2
s_f = 1                         if e ≤ tolFull
    = 1 − (e − tolFull)/(tolZero − tolFull)  if tolFull < e < tolZero
    = 0                         otherwise
unvoiced frames inside a note → s_f = 0 (but see onset grace)
```
- **Tolerance curves by preset:**
  - Gentle: tolFull 50, tolZero 150;
  - Standard: 35 / 100;
  - Strict: 20 / 60.
- **Onset grace:** ignore the first 80 ms of each note (allows a scoop). If the onset lands late but within 150 ms, the note gets 90% credit instead of losing frames.
- **Note score** = mean s_f over its frames (after grace). Golden notes are weighted ×2 in the song total.
- **Line score** = duration-weighted mean of note scores in the line.
- **Song score (0–100)** = 100 × duration-weighted mean over pitched notes. Freestyle and rap notes are excluded.
- **Steadiness** (for exercises) = σ of cents over the held portion.
- **Bias** = signed mean cents over a region. Drives the "flat on long high notes" messages.

**🎤 Coach challenge:** the score must not punish vibrato or natural scoops. **💻 Dev:** the onset grace covers scoops. Vibrato within ±50 cents stays inside the Gentle tolerance; for Standard/Strict, frames are smoothed with a 120 ms moving average before scoring (vibrato rate is about 5–7 Hz). Performous and allkaraoke inspired the frame-tolerance idea; no code is copied from Performous (GPL).

### 6.5 Recommender logic

Summarised here; the full design is in §7.
- **Hard filter (voice fit):** the song's transposed melody range must lie inside the learned comfortable range, with a 2-semitone extra margin when `range_source = estimated`. The stretch bucket allows the top to reach the stretch ceiling.
- **Rank:** `score = 0.45·taste + 0.35·fit + 0.20·explore` (diversity and novelty). The weights are config, not code.
- **Bucket** by difficulty versus level, and by fit headroom.

### 6.6 Coaching-summary generation

**Provider interface (💻 Dev):**
```ts
interface CoachProvider {
  id: "template" | "claude" | "ollama";
  summarize(stats: SessionStats, opts: { language: "en" | "taglish" }): Promise<CoachSummary>;
}
```

**Output schema (shared by all providers; validated with Zod):**
```ts
const CoachSummarySchema = z.object({
  headline: z.string(),                       // ≤ 12 words
  wins: z.array(z.string()).min(1).max(2),    // each cites a number from stats
  focus: z.object({
    issue: z.string(),                        // one issue only
    why: z.string(),                          // plain-language cause
    drill_id: z.string(),                     // must be an exercise id from the library
  }),
  next_session: z.string(),
  health_note: z.string().nullable(),         // only if a health flag was raised
});
```

**Template provider (default, offline, and the test baseline).** Deterministic rules over the stats:
- best region → win;
- worst region with ≥ 6 attempts → focus;
- bias sign → wording ("a little high/low");
- a stats pattern → a drill-mapping table (e.g. flat on long notes → P4 plus a breath-support cue; late onsets → P2 slides).

There are about 25 phrase variants per slot, in English and Taglish, to avoid repetition.

**Claude provider (D6).** 🏗️ Architect's choices:
- **Model:** `claude-opus-5-6` by default (the current Opus; best judgement for gentle, accurate coaching language). The model is a Settings field, so the owner can switch to a cheaper model (e.g. `claude-haiku-5-5`) if he chooses. Note: Claude Opus 5.6 requires the API organisation to have 30-day data retention, which is the standard setting. Only numeric stats are sent anyway.
- **Call shape:** the official TypeScript SDK, `@anthropic-ai/sdk`.
  - Browser use must be enabled explicitly with `dangerouslyAllowBrowser: true` (the SDK disables browsers by default to protect keys). That is acceptable here because the key belongs to the only user, on his own machine.
  - **Structured output:** `client.messages.parse()` with `output_config: { format: zodOutputFormat(CoachSummarySchema) }`.
  - `output_config.effort: "low"` (short summarisation task; Opus 5.6 defaults to `medium`, so set it explicitly). Thinking is adaptive, and on this model it cannot be disabled.
  - `max_tokens: 2000`.
- **Stop-reason handling:** use the output only if `stop_reason === "end_turn"`. On `refusal`, `schema_enforcement_failed`, `max_tokens` or any thrown error (including a JSON parse error from `parse()`), fall back silently to the template provider and log the reason locally.
- **Refusal fallbacks:** enable the server-side fallback (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`) on the beta messages endpoint. ⚠️ Confirm during implementation that the beta namespace's `parse` accepts the Zod output format. If not, call `create` with the JSON-schema format and validate with Zod ourselves. A refusal is very unlikely for this content, and the template fallback covers it either way.
- **Sketch** (not final code):
  ```ts
  import Anthropic from "@anthropic-ai/sdk";
  import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

  const client = new Anthropic({ apiKey: settings.anthropicKey, dangerouslyAllowBrowser: true });
  const res = await client.messages.parse({
    model: settings.claudeModel ?? "claude-opus-5-6",
    max_tokens: 2000,
    system: COACH_SYSTEM_PROMPT,            // persona + §3.4 rules + drill table; stable → cacheable
    messages: [{ role: "user", content: JSON.stringify({ language, stats }) }],
    output_config: { effort: "low", format: zodOutputFormat(CoachSummarySchema) },
  });
  if (res.stop_reason !== "end_turn" || !res.parsed_output) return templateProvider.summarize(stats, opts);
  return guardrails(res.parsed_output, stats) ?? templateProvider.summarize(stats, opts);
  ```
- **Cost estimate:** about 2.5K input tokens (system prompt of about 1.5K plus stats of about 1K) and about 600 output tokens. At $4/MTok in and $20/MTok out, that is ≈ $0.01 + $0.012 ≈ **$0.02–0.03 per summary**, or about **$0.50/month** at 20 sessions. The system prompt is below the minimum cacheable size for Opus, so prompt caching isn't worth wiring up in the MVP.

**Ollama provider:**
- `POST http://localhost:11434/api/chat` with `format: <JSON schema of CoachSummarySchema>` and `stream: false`. Default model is user-chosen; the README suggests a small instruct model.
- The owner must start Ollama with `OLLAMA_ORIGINS=<site origin>` (CORS). The Settings page shows the exact command.

**Guardrails (all providers):**
1. Zod-valid.
2. `drill_id` exists in the library.
3. There are no banned words (§3.4), checked case-insensitively, including Taglish equivalents.
4. At least one number in `wins` matches a number in the stats (±1 rounding).
5. Total length ≤ 120 words.
6. `health_note` is non-null only if `stats.health_flags` is non-empty.

If any check fails, use the template output and store the failure reason for the eval set (§11.3).

**System prompt outline** (versioned in `src/domain/coach/prompt.v1.md`):
- persona (a warm, experienced vocal coach for adult beginners);
- the audience's belief that he is "tone deaf";
- the wording rules table (§3.4) verbatim;
- the health rules relevant to summaries;
- the drill table (id → name → when to use);
- "Use only facts present in the stats. Never invent numbers.";
- Taglish guidance with 3 examples.

---

## 7. Song recommender design

> **💻 Senior Developer** (data and algorithm) **+ 🎤 Voice Coach** (difficulty, buckets, what counts as an easy win)

### 7.1 Data sources for song metadata and vocal ranges

| Source | Use | Notes |
|---|---|---|
| **Own catalog CSV in the repo** (`data/catalog/songs.csv`) | Primary source: title, artist, year, language, genres, local karaoke popularity, original key, melody range, difficulty features | Facts only, no lyrics. Contributions by PR. A schema check runs in CI. |
| **Imported UltraStar charts** | Computes the exact melody range, tessitura, max interval, sustained-note stats and BPM → upgrades the row to `range_source = chart` | Stays local. The derived *numbers* may be contributed back to the CSV by the owner (numbers aren't lyrics). |
| **MusicBrainz** (CC0 core data) | Optional enrichment: canonical artist and recording IDs, release year | Done by a dev script offline (`tools/catalog/enrich.ts`), never at runtime. Respect its rate limit (1 req/s, with a User-Agent identifying the project, not the owner). |
| Spotify Web API | ❌ Not used. Audio-feature endpoints are restricted for new apps, and its terms are unfriendly to this use. | — |
| Hand estimates (`estimated`) | Initial ranges for the 200 seed songs, entered by the contributor from listening or a reference sheet | Treated with the 2-semitone safety margin (D10) |

**Catalog row schema (`songs.csv`):**

| Column | Type | Example | Notes |
|---|---|---|---|
| `id` | slug | `eraserheads-ang-huling-el-bimbo` | stable |
| `title`, `artist` | text | `Ang Huling El Bimbo`, `Eraserheads` | |
| `year` | int | `1995` | original release |
| `language` | enum list | `fil` / `en` / `fil;en` | |
| `origin` | enum | `PH` / `US` / `UK` / … | |
| `genres` | list | `opm;alt-rock` | controlled vocabulary in `data/catalog/genres.json` |
| `ph_karaoke_popularity` | 1–5 | `5` | contributor judgement of how much of a videoke staple it is |
| `original_key` | text | `C` / `Am` | optional |
| `melody_low_midi`, `melody_high_midi` | int | `48`, `64` | lead vocal, original key |
| `tessitura_midi` | float | `57.5` | duration-weighted median pitch, if known |
| `range_source` | enum | `estimated` / `chart` / `verified` | |
| `max_interval_semitones` | int | `7` | optional |
| `sustained_high_notes` | int | `3` | notes ≥ 1 s within the top 3 semitones, optional |
| `bpm` | int | `126` | optional |
| `melisma` | 0–2 | `0` | runs and riffs; hard for beginners |
| `youtube_karaoke_ids` | list of `id@offset` | `abc123@0;def456@-3` | **links only**; offset = semitones relative to the original |
| `notes` | text | | free text, no lyrics |

Illustrative seed entries (the real seed list is compiled as a separate task, and ranges start as `estimated`):

| Bucket | Examples |
|---|---|
| OPM, 1990s classics still sung at videoke | Eraserheads: "Ang Huling El Bimbo", "Pare Ko"; Moonstar88: "Torete" |
| OPM, 2000s–2010s | Sugarfree: "Hari ng Sablay"; Ben&Ben: "Kathang Isip"; IV of Spades: "Mundo"; juan karlos: "Buwan" |
| US/English karaoke staples | Oasis: "Wonderwall"; The Killers: "Mr. Brightside"; Jason Mraz: "I'm Yours"; Plain White T's: "Hey There Delilah"; Ed Sheeran: "Perfect" |

### 7.2 Matching algorithm

```
INPUT  voice: {comfLow, comfHigh, stretchHigh, perNotePosterior}
       taste: weights over features
       level: L0..L5
       catalog rows, history
FOR each song s:
  sources = available sources for s (local file? chart? youtube ids with offsets?)
  candidate transpositions T(s) =
      local audio → {-5..+5}
      youtube     → offsets declared in youtube_karaoke_ids (often just {0})
      none yet    → {-5..+5} ("needs a source": shown with a hint)
  margin = (s.range_source == estimated) ? 2 : 0
  for t in T(s):
      lo = s.low + t ; hi = s.high + t
      fits     = lo ≥ comfLow + margin  AND hi ≤ comfHigh − margin
      stretchy = lo ≥ comfLow + margin  AND hi ≤ stretchHigh − margin AND not fits
      fitScore(t) = mean over melody notes (or uniform over [lo,hi] if no chart)
                    of posterior hit-probability at that semitone
                    − 0.03·|t|          // prefer original key when tied
  pick t* = argmax fitScore among fitting t (else among stretchy t)
  if none: exclude s
  difficulty(s) = f(range span, max interval, sustained_high_notes, melisma, bpm)  → 1..5
  taste(s)  = σ(w · features(s))       // see 7.4
  explore(s)= novelty (not recently shown) + diversity (language/genre/decade balance)
  score     = 0.45·taste + 0.35·fitScore(t*) + 0.20·explore
BUCKETS
  easy win   : fits AND difficulty ≤ levelDifficulty − 1 AND fitScore ≥ 0.8      (top 3 by score)
  on level   : fits AND difficulty ≈ levelDifficulty                              (top 3)
  stretch    : stretchy OR difficulty = levelDifficulty + 1                       (top 1–2)
```
`levelDifficulty`: L0–L1 → 1, L2 → 2, L3 → 3, L4 → 4, L5 → 5.

**🎤 Coach rules for difficulty and buckets:**
- An "easy win" must have a narrow range (≤ 10 semitones after transposition), a mostly stepwise melody, a moderate tempo, no melisma, and no sustained notes in the top 2 semitones of his comfortable range.
- Show **at most 2 stretch goals**, always labelled "Stretch goal: worth a try when you're warmed up".
- Never put a stretch song first on screen.
- After a song is sung with a score of 70 or more, celebrate it and suggest its "next step" sibling (similar taste, difficulty +1).

### 7.3 Generation and region weighting

- **Generation prior.** People tend to bond most with music from their teens and early twenties (the "reminiscence bump"). Born 1999 → peak weight for **2005–2020** releases. The prior is a smooth curve: 1.0 inside 2005–2020, then decaying by 0.1 per year outside it, with a floor of 0.4.
- **Region prior.** `ph_karaoke_popularity` (1–5) adds a bonus. Timeless videoke staples from any decade get a floor of 0.8, so classics still appear.
- **Language balance.** With no data, aim for about 50/50 Filipino/English in each bucket. After 20+ signals, follow the learned preference but keep ≥ 1 of the minority language per refresh (unless the owner turns this off).
- The priors feed the taste score as features and fade as real signals accumulate (their weight is ×1/(1 + n_signals/15)).

### 7.4 Taste model and cold start

- **Features:** artist (one-hot for artists with ≥ 2 songs), genres (multi-hot), language, decade, origin, popularity, priors (7.3).
- **Signals → labels:**

  | Signal | Label weight |
  |---|---|
  | onboarding "Know it & like it" | +1.0 |
  | "Know it, not for me" | −1.0 |
  | "Don't know it" | 0 (but reduces familiarity) |
  | 👍 | +1.0 |
  | 👎 | −1.0 |
  | practised ≥ 60 s | +0.5 |
  | finished | +0.7 |
  | replayed | +0.8 |
  | skipped within 15 s | −0.4 |

- **Model:** online logistic regression (L2 regularisation, learning rate 0.1), updated on each signal. It stays explainable: the top positive feature names the "taste reason" on the card ("Because you liked OPM alt-rock").
- **Cold start:**
  1. No range test → the recommender shows "Do the 5-minute range test to unlock songs for your voice" with no list. **🎤 Coach:** we never guess fit.
  2. Range test done, no taste signals → the priors only (staples 2005–2020, PH popularity, 50/50 language).
  3. The onboarding round picks 20 songs by greedy max-coverage over (decade × language × genre), restricted to songs that are well known (popularity ≥ 4).
- **Taste vs. voice (owner's point, D11):** the UI keeps them separate on every card, e.g. "Voice fit: great in key −2 · Taste: you liked similar songs", so the owner understands *why* a song he loves isn't in "easy wins" yet.

---

## 8. Data models and API contracts

> **💻 Senior Developer**

### 8.1 SQLite schema (v1)

```sql
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);          -- JSON values; includes provider, model, api key, language, tolerance, notation, latency offsets

CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  birth_year INTEGER, sex TEXT, region TEXT, languages TEXT,                 -- 'en;fil'
  speaking_midi REAL, level TEXT NOT NULL DEFAULT 'L0',
  created_at TEXT NOT NULL
);

CREATE TABLE session (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL, ended_at TEXT,
  level_at_start TEXT NOT NULL,
  warmup_done INTEGER NOT NULL DEFAULT 0,
  voiced_seconds REAL NOT NULL DEFAULT 0,
  health_flags TEXT NOT NULL DEFAULT '[]',                                    -- JSON array
  device_label TEXT
);

CREATE TABLE attempt (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                                                         -- 'exercise' | 'song' | 'range' | 'baseline'
  exercise_id TEXT, song_id TEXT, transpose INTEGER,
  started_at TEXT NOT NULL, duration_ms INTEGER NOT NULL,
  score REAL, hit_rate REAL, mean_abs_cents REAL, bias_cents REAL, stability_sd_cents REAL,
  params TEXT NOT NULL DEFAULT '{}'                                           -- JSON: targets, tolerance, level
);
CREATE INDEX attempt_session ON attempt(session_id);

CREATE TABLE note_event (                                                     -- one row per scored target note
  attempt_id INTEGER NOT NULL REFERENCES attempt(id) ON DELETE CASCADE,
  target_midi INTEGER NOT NULL, start_ms INTEGER NOT NULL, dur_ms INTEGER NOT NULL,
  score REAL NOT NULL, mean_cents REAL, sd_cents REAL, onset_ms INTEGER
);
CREATE INDEX note_event_midi ON note_event(target_midi);

CREATE TABLE pitch_trace (
  attempt_id INTEGER PRIMARY KEY REFERENCES attempt(id) ON DELETE CASCADE,
  frame_hz REAL NOT NULL,                                                     -- e.g. 187.5
  codec TEXT NOT NULL,                                                        -- 'f32-u8-i8-delta-v1'
  data BLOB NOT NULL
);

CREATE TABLE note_stats (                                                     -- learned voice model (6.2)
  midi INTEGER PRIMARY KEY,
  alpha REAL NOT NULL, beta REAL NOT NULL,
  sum_abs_cents REAL NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0,
  bias_cents REAL NOT NULL DEFAULT 0, sd_cents REAL, last_seen TEXT
);

CREATE TABLE range_result (
  id INTEGER PRIMARY KEY, session_id INTEGER REFERENCES session(id),
  full_low_midi REAL, full_high_midi REAL, comf_low_midi REAL, comf_high_midi REAL,
  voice_type TEXT, voice_type_confidence TEXT, created_at TEXT NOT NULL
);

CREATE TABLE baseline (
  id INTEGER PRIMARY KEY, session_id INTEGER REFERENCES session(id),
  match_hit_rate REAL, match_mean_abs_cents REAL, discrimination_threshold_cents REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE song_override (                                                   -- local upgrades to catalog rows
  song_id TEXT PRIMARY KEY,
  melody_low_midi INTEGER, melody_high_midi INTEGER, tessitura_midi REAL,
  max_interval_semitones INTEGER, sustained_high_notes INTEGER, bpm INTEGER,
  range_source TEXT NOT NULL                                                  -- 'chart' | 'verified'
);

CREATE TABLE user_song (                                                       -- songs the owner added (not in catalog)
  song_id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE chart (
  id INTEGER PRIMARY KEY, song_id TEXT NOT NULL,
  source_name TEXT, imported_at TEXT NOT NULL,
  raw_txt TEXT NOT NULL,                                                      -- local only; never exported to catalog
  parsed TEXT NOT NULL                                                        -- JSON: notes[], lines[], bpm, gap
);

CREATE TABLE media_source (
  id INTEGER PRIMARY KEY, song_id TEXT NOT NULL,
  kind TEXT NOT NULL,                                                         -- 'local' | 'youtube'
  youtube_id TEXT, key_offset INTEGER NOT NULL DEFAULT 0,
  local_file_name TEXT, chart_offset_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE taste_signal (
  id INTEGER PRIMARY KEY, song_id TEXT NOT NULL, kind TEXT NOT NULL,          -- 'onboard_like' | 'thumb_up' | 'skip' ...
  weight REAL NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE taste_model (id INTEGER PRIMARY KEY CHECK (id = 1), weights TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE recommendation_log (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, song_id TEXT NOT NULL,
  bucket TEXT NOT NULL, transpose INTEGER, score REAL, fit REAL, taste REAL, reasons TEXT
);

CREATE TABLE coach_summary (
  session_id INTEGER PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT, language TEXT NOT NULL,
  stats_json TEXT NOT NULL, summary_json TEXT NOT NULL,
  guardrail_result TEXT NOT NULL, latency_ms INTEGER, created_at TEXT NOT NULL
);
```

Local files are never stored (they are re-selected by the user each time; we only keep their name). Raw chart text **is** stored locally so songs can be replayed, and it is excluded from any "contribute numbers" export.

### 8.2 Internal API contracts (TypeScript)

```ts
// --- Audio engine (worklet → main) ---
type PitchFrame = {
  t: number;          // AudioContext time (s) of window centre
  hz: number | null;  // null = unvoiced
  clarity: number;    // 0..1
  rms: number;        // dBFS
};
interface AudioEngine {
  start(deviceId?: string): Promise<void>;
  stop(): void;
  onFrame(cb: (f: PitchFrame) => void): Unsubscribe;
  measureNoiseFloor(ms?: number): Promise<number>;  // dBFS
  readonly inputLatencySec: number;                 // best-effort estimate
}
interface ToneGenerator { play(midi: number, ms: number, timbre?: Timbre): Promise<void>; }

// --- Domain ---
type ExerciseDef = {
  id: string; name: string; level: Level[]; kind: "match" | "hold" | "sequence" | "ear";
  pattern: number[];             // semitone offsets from root
  rootPolicy: "speaking" | "comfortable-mid" | "random-in-comfortable";
  noteMs: number; repeats: number; tolerancePreset?: TolerancePreset; instructions: I18n;
};
type AttemptResult = { exerciseId: string; noteEvents: NoteEvent[]; score: number; hitRate: number; biasCents: number; stabilitySd?: number; };
interface ProgressionEngine { planToday(): SessionPlan; recordSession(s: SessionResult): LevelChange | null; }
interface VoiceModel { update(events: NoteEvent[]): void; comfortableRange(): MidiRange; stretchHigh(): number; hitProb(midi: number): number; }

// --- Recommender ---
type Recommendation = {
  songId: string; bucket: "easy" | "level" | "stretch";
  transpose: number; source: "local" | "youtube" | "needs-source";
  fit: number; taste: number; score: number;
  reasons: { fit: string; taste: string };
};
interface Recommender { recommend(now: Date): Promise<Recommendation[]>; signal(songId: string, kind: TasteSignalKind): Promise<void>; }

// --- Charts ---
type ChartNote = { type: "normal" | "golden" | "freestyle" | "rap"; startSec: number; durSec: number; midi: number; syllable: string; };
interface ChartParser { parse(txt: string): { meta: ChartMeta; notes: ChartNote[]; lines: number[]; warnings: string[] }; }

// --- Persistence ---
interface Repo {           // implemented by SqliteRepo (default) and DexieRepo (fallback)
  sessions: SessionRepo; attempts: AttemptRepo; noteStats: NoteStatsRepo; settings: SettingsRepo;
  songs: SongRepo; taste: TasteRepo; summaries: SummaryRepo;
  exportBackup(): Promise<Blob>; importBackup(file: File): Promise<void>;
}

// --- Coaching ---
interface CoachProvider { id: "template" | "claude" | "ollama"; summarize(stats: SessionStats, opts: CoachOpts): Promise<CoachSummary>; }
```

**DB worker protocol:** `postMessage({id, op: "query" | "exec" | "tx", sql, params})` → `{id, rows | error}`. Kysely runs on the main thread with a custom dialect that forwards compiled SQL to the worker. All writes in a session close go in one transaction.

### 8.3 External contracts

| Endpoint | Method | Request | Response |
|---|---|---|---|
| `https://api.anthropic.com/v1/messages` (via SDK) | POST | model, max_tokens, system, messages[{user: {language, stats}}], output_config {effort, format} | Message with `parsed_output` (CoachSummary) |
| `http://localhost:11434/api/chat` | POST | `{model, messages, format: <json schema>, stream: false}` | `{message: {content: "<json>"}}` → Zod parse |
| YouTube IFrame Player API | JS | `new YT.Player(el, {videoId, host: "https://www.youtube-nocookie.com"})` | `getCurrentTime()`, state events |
| Static: `/catalog.json` | GET | — | Built from the CSV at build time: `{version, songs[]}` |

---

## 9. Tech stack and repo structure

> **💻 Senior Developer**

### 9.1 Stack

| Layer | Choice | Licence | Why |
|---|---|---|---|
| Build / dev | Vite, TypeScript (strict) | MIT / Apache-2.0 | Fast dev loop; worklet and worker bundling |
| UI | React, React Router; plain CSS modules (no UI kit) | MIT | Familiar, small |
| Charts / visuals | Canvas 2D for the pitch line; small SVG for the progress graphs | — | No heavy chart lib needed |
| Audio | Web Audio API, AudioWorklet | — | Low latency |
| Pitch | `pitchy` | ISC-style | MPM, fast |
| Pitch shift | `signalsmith-stretch` (WASM/JS build) | MIT | Good quality time and pitch stretch; avoids GPL Rubber Band. MPL-2.0 SoundTouchJS is the fallback. |
| DB | `@sqlite.org/sqlite-wasm` (OPFS SAH pool) + Kysely | Apache-2.0 / MIT | D5 |
| DB fallback | Dexie | Apache-2.0 | D5 |
| Validation | Zod | MIT | Schemas for the LLM output, catalog and settings |
| LLM | `@anthropic-ai/sdk` | MIT | D6 |
| Tests | Vitest, Playwright, fast-check (property tests) | MIT | §11 |
| Pitch eval harness | Python 3 + `mir_eval` (MIT) + numpy, in `tools/eval-pitch/`; dev-only | MIT | Standard f0 metrics |
| Lint / format | ESLint, Prettier | MIT | |
| CI / CD | GitHub Actions → GitHub Pages | — | Static deploy |

### 9.2 Open-source reuse: fork or library?

| Project | Licence | Decision | What it contributes |
|---|---|---|---|
| **Asvarox/allkaraoke** | MIT | **Don't fork; port small pieces with attribution** | Its UltraStar parser and timing conventions (the reference for §6.3), and ideas for note-lane rendering and frame-based scoring. Forking would import a multi-player party-game architecture (phones as mics via WebRTC, game modes) that we don't need. |
| **vocalous/app** | MIT | **Reference / borrow UI ideas** | A web pitch-practice UX: target lanes and a pitch-trail rendering approach. |
| **rakuri255/UltraSinger** | MIT | **Use as an external tool (not a dependency)** | Generates UltraStar charts from the owner's own audio, offline on his PC. We write a how-to guide; we don't bundle or host it. Its own dependencies have their own licences; the owner runs it locally. |
| **performous/performous** | GPL-2.0-or-later | **Reference only, no code copied** | Mature scoring and pitch-display concepts. Reading the code for ideas is fine; copying it would force GPL on us, which conflicts with D3 MIT. |
| **tomansion/vocal-range-viewer** | **No licence file** (all rights reserved by default) | **Ideas only, no code** | Range-visualisation inspiration for M8. |
| **CREPE** (marl/crepe) | MIT | Could (C1) | Accurate f0 for offline re-analysis |
| **Spotify Basic Pitch** | Apache-2.0 | Could (C2) | Note-event transcription for chart drafting |
| **Demucs** | MIT | Not in the MVP (used inside UltraSinger on the PC) | Vocal separation |

### 9.3 Repo structure

```
singing-coach-ai/
├─ README.md                    # what it is, run locally, privacy statement, get an API key
├─ LICENSE                      # MIT
├─ THIRD_PARTY_NOTICES.md       # attributions (allkaraoke parser port, etc.)
├─ CLAUDE.md                    # conventions for Claude Code sessions (added with the plan)
├─ .claude/agents/              # persona subagents (architect, developer, qa, voice-coach)
├─ index.html
├─ vite.config.ts
├─ public/
│  └─ catalog.json              # generated at build from data/catalog
├─ data/
│  └─ catalog/
│     ├─ songs.csv              # metadata only — NO lyrics/audio/charts
│     ├─ genres.json
│     └─ schema.ts              # zod schema used by CI validation + build
├─ src/
│  ├─ audio/                    # engine, worklet, tone generator, pitch shifter, latency
│  │  ├─ worklet/pitch-processor.ts
│  │  ├─ engine.ts
│  │  └─ tone.ts
│  ├─ domain/                   # pure TS, no DOM — heavily unit-tested
│  │  ├─ pitch/                 # cents, folding, smoothing, gating
│  │  ├─ exercises/             # *.json defs + runner logic
│  │  ├─ scoring/
│  │  ├─ range/                 # range test analysis, voice type
│  │  ├─ voice-model/           # Beta posterior
│  │  ├─ progression/
│  │  ├─ recommender/           # filter, transposition, scoring, buckets, taste model
│  │  ├─ charts/ultrastar.ts
│  │  └─ coach/                 # stats builder, template provider, prompt.v1.md, guardrails
│  ├─ providers/                # claude.ts, ollama.ts (I/O adapters)
│  ├─ db/                       # worker, migrations/, kysely dialect, SqliteRepo, DexieRepo
│  ├─ ui/                       # React screens & components
│  └─ main.tsx
├─ tests/
│  ├─ unit/                     # vitest (mirrors src/domain)
│  ├─ e2e/                      # playwright with fake audio capture
│  └─ fixtures/                 # synthetic wavs (generated), session stats, charts we wrote ourselves
├─ tools/
│  ├─ eval-pitch/               # python: mir_eval harness + dataset download scripts (no audio committed)
│  ├─ eval-coach/               # LLM-summary rubric eval runner
│  ├─ gen-fixtures/             # synth tone/vowel generator
│  └─ catalog/                  # validate.ts, enrich.ts (MusicBrainz, offline)
├─ docs/
│  ├─ superpowers/specs/        # this document
│  ├─ superpowers/plans/        # implementation plan (next)
│  ├─ adr/                      # architecture decision records (0001-sqlite-wasm.md, …)
│  └─ guides/make-a-chart-with-ultrasinger.md
└─ .github/workflows/ci.yml     # lint, typecheck, unit, catalog validate, build, e2e, deploy
```

`.gitignore` must include `*.txt` under `charts/`, `*.mp3`, `*.m4a`, `*.wav` outside `tests/fixtures/generated`, and `datasets/`, so copyrighted material isn't committed by accident.

---

## 10. Real-time audio pipeline and latency budget

> **💻 Senior Developer**

### 10.1 Pipeline

```
getUserMedia({audio:{echoCancellation:false, noiseSuppression:false, autoGainControl:false, channelCount:1}})
  → MediaStreamAudioSourceNode (AudioContext{latencyHint:"interactive"})
  → AudioWorkletNode "pitch-processor"
       • accumulates 128-sample quanta into a ring buffer
       • every 256 samples: take last 1024 (or 2048 in low mode) → pitchy.findPitch → rms
       • posts PitchFrame (transferable-free small object; ~190 msgs/s)
  → main thread PitchEngine: gates, median-3, octave-jump guard, cents/target
  → frame queue → requestAnimationFrame draws all frames since last paint
```
The worklet doesn't connect to the destination, so no mic monitoring is played back.

### 10.2 Latency budget: voice to pixel (exercise mode)

| Stage | Typical | Worst-case budget |
|---|---|---|
| Mic hardware + OS + browser input buffering (wired/built-in, Chrome desktop) | 10 ms | 20 ms |
| AudioWorklet quantum (128 @ 48 kHz) | 2.7 ms | 2.7 ms |
| Analysis window (1024 samples; estimate refers to window centre ⇒ ≈ half window of lag) | 10.7 ms | 21.3 ms |
| Pitch compute (MPM, 1024) | < 1 ms | 1 ms |
| Worklet → main `postMessage` | < 1 ms | 1 ms |
| Smoothing (median-3 at 5.3 ms hop ⇒ 1 hop delay) | 5.3 ms | 5.3 ms |
| Wait for next `requestAnimationFrame` (60 Hz) | 8 ms | 16.7 ms |
| Display scan-out | 5 ms | 10 ms |
| **Total** | **≈ 43 ms** | **≈ 78 ms** |

**Target: p95 ≤ 60 ms and p50 ≤ 45 ms on desktop Chrome/Edge with a wired or built-in mic.** Firefox and Safari: p95 ≤ 80 ms. Low mode (2048 window) adds about 11 ms; it's accepted for notes below 110 Hz because low notes are perceived as slower anyway.

**Measured, not assumed:** a Playwright test with Chrome's fake audio capture (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`) plays a WAV with tone onsets at known times. It asserts frame timestamps: the onset-to-first-voiced-frame `AudioContext` time difference covers the pipeline up to `postMessage`. Render latency is measured separately with `performance.now()` at draw time. A manual hardware loopback check (speaker → mic) is in the release checklist.

### 10.3 Song mode timing

Song mode needs **alignment**, not low latency. Each frame is compared with the chart note that was due at `frameTime − (inputLatency + outputLatency + userOffset)`.
- `outputLatency` comes from `AudioContext.outputLatency + baseLatency` (Chrome/Firefox). For YouTube, it's estimated in the calibration step.
- **Bluetooth headphones** typically add 150–300 ms of output latency. This is handled by calibration (S7), plus a warning that wired is better.
- YouTube sync: poll `getCurrentTime()` every 100 ms, keep a local clock (`AudioContext.currentTime`) slaved to it with a PLL-style correction. A hard resync happens if drift exceeds 120 ms.

### 10.4 Noisy-room handling

- Disable browser AGC, NS and EC (they distort pitch and pump levels).
- Measure the noise floor at session start; set the gate at the floor + 12 dB.
- Clarity gate ≥ 0.90; reject frames outside 60–1100 Hz.
- Headphones are required for songs; tone gating during exercises.
- If more than 40% of frames during intended singing are rejected as noise, show a "Noisy room detected" tip (closer to the mic, headphones, quieter spot).

### 10.5 Performance rules

- No allocations in the worklet's `process()` (preallocated buffers).
- Never block the main thread during exercises: DB writes are batched at the end of each attempt and posted to the DB worker.
- The pitch-shift worklet runs only in song mode.
- A CPU budget check reports the worklet's processing time via a `SharedArrayBuffer`-free counter message once per second (debug overlay).

---

## 11. Testing plan

> **💻 Senior Developer** (technical validation) **+ 🎤 Voice Coach** (learning and coaching quality)

### 11.1 Test layers

| Layer | Tool | What |
|---|---|---|
| Unit | Vitest | cents math, folding, smoothing, gating, UltraStar parser (our own test charts), scoring curves, range analysis, voice-type classifier, Beta posterior, progression rules, recommender filter/transposition/buckets, taste model updates, guardrails, template summariser |
| Property | fast-check | **Recommender never returns a non-stretch song outside the comfortable range**; the stretch bucket never exceeds stretchHigh; transposition stays within ±5 (local) or a declared offset (YouTube); estimated rows respect the 2-semitone margin |
| Integration | Vitest + worker shim | DB migrations up from empty; export → import round-trip equality; Dexie fallback passes the same Repo contract tests |
| E2E | Playwright (Chromium), fake mic WAVs | first run → baseline → range test → exercise → summary (template); assert DOM states and stored rows; **privacy test:** intercept all requests and assert only allowed hosts are called, with no body over 16 KB and no `audio/*` content |
| Latency | Playwright + fake capture | §10.2 automated measurement; fails CI if p95 (pipeline part) exceeds 30 ms |
| Cross-browser | Manual checklist | Chrome, Edge, Firefox, Safari (macOS); wired mic, built-in mic, Bluetooth headset |

### 11.2 Pitch accuracy validation

- **Synthetic fixtures** (generated by `tools/gen-fixtures`, committed as small WAVs):
  - sine, sawtooth and formant-synthesised vowels (/a/, /i/, /u/) across MIDI 40–76;
  - with vibrato (±30/±60 cents at 5.5 Hz), scoops, and octave-ambiguous timbres;
  - white, pink and "room" noise at SNR 30/20/10/5 dB.
- **Real singing datasets** (downloaded by a script, **never committed**):
  - *vocadito* (solo singing with f0 annotations; check its licence, believed to be CC BY 4.0);
  - *MIR-1K* (research use).
  - Licences are re-checked before use and recorded in `tools/eval-pitch/DATASETS.md`.
- **Owner recordings:** with consent (it's the owner), record 10 short clips of his own voice, label them semi-automatically, and keep them local only (git-ignored).
- **Metrics** (`mir_eval.melody`): Raw Pitch Accuracy (within ±50 cents), Raw Chroma Accuracy, voicing recall and false-alarm rate, plus the **octave-error rate**.
- **Acceptance thresholds** for the MVP live engine:

  | Condition | RPA | Voicing FA | Octave errors |
  |---|---|---|---|
  | Clean synthetic and datasets | ≥ 0.90 | ≤ 0.10 | ≤ 2% |
  | 10 dB SNR | ≥ 0.80 | ≤ 0.15 | ≤ 4% |

  If the thresholds aren't met: tune the gates, then evaluate the YIN/pYIN fallback.
- The harness runs in CI on the synthetic set (fast). The full dataset run is manual, weekly.

### 11.3 Coaching-quality validation

**🎤 Coach rubric**, scored 1–5 per criterion; a summary passes if every criterion is 4 or more and there are no hard fails:

| Criterion | Hard fail if |
|---|---|
| **Accurate**: every claim is supported by the stats | any invented number or wrong direction (says flat when bias is sharp) |
| **Specific**: names a note region, exercise or number | generic ("good job, keep practising") |
| **One focus** | more than one corrective point |
| **Actionable**: a real drill from the library with a cue | missing or unknown drill |
| **Encouraging and respectful** | any banned word; sarcasm; comparing to others |
| **Safe**: health note when flags are present; no medical claims | ignores a strain flag |
| **Language**: correct English/Taglish register | mixed or wrong language |

**Process:**
1. `tests/fixtures/session-stats/`: about 40 hand-built stats fixtures covering a strong session, a weak session, a strain flag, octave confusion, flat on highs, sharp on lows, very short sessions, the first session ever, a level-up, and Taglish.
2. Run every provider over all fixtures (`tools/eval-coach`). **Automated checks** are the guardrails (§6.6). A **model-graded check** uses Claude with the rubric as the judge, run only by the owner, since it costs a few cents.
3. **Human review**: the owner, acting as the Coach, reads 10 random outputs weekly and marks pass/fail. Failures become new fixtures.
4. Gate: the template provider must pass 100% of the automated checks. Claude must reach a guardrail pass rate of 95% or more, and 90% or more on the human-judged rubric, before becoming the default when a key is present.

### 11.4 Learning-outcome validation (does it actually teach?)

**🎤 Coach:**
- **Week 0 baseline** (M6), re-tested **at weeks 4 and 8** with the same protocol: pitch-match hit rate, mean |cents|, discrimination threshold, comfortable range.
- Success: the hit rate improves by 20 percentage points or more, or reaches 80% or more in the comfortable range; steadiness σ falls by 25% or more.
- Engagement signals: sessions per week, abandonment points (which screen a session ends on).
- **Wording A/B (lightweight):** compare self-reported "how did that feel?" (a 1–5 emoji tap after the summary) across summary styles. Single user, so this is directional only.

### 11.5 Recommender validation

- Fixture profiles: narrow baritone, wide tenor-ish, and post-training expanded. Golden-file expected buckets for a 30-song mini catalog.
- An offline replay of the owner's logged signals checks that 👎 items stop appearing and liked artists rise within 3 refreshes.

---

## 12. Risks, open questions and licensing review

> **All three**

### 12.1 Risks

| # | Risk | Owner | Likelihood / impact | Mitigation |
|---|---|---|---|---|
| R1 | SQLite-wasm SAH pool needs cross-origin isolation in practice, or conflicts with the YouTube iframe | 💻 | Med / Med | Day-1 spike; Dexie fallback behind the same `Repo` interface (D5) |
| R2 | MPM octave errors on breathy or low male voice | 💻 | Med / High | Low-mode window, octave-jump guard, octave folding through L2, YIN fallback, accuracy harness |
| R3 | Browser audio processing distorts pitch (AGC/NS) or Bluetooth HFP drops to 16 kHz | 💻 | Med / Med | Constraints off; device warning; wired recommended |
| R4 | Song sync drift with YouTube (ads, buffering) | 💻 | High / Med | Drift correction, resync, pause on buffering, chart offset control; local-file mode as the "precise" path |
| R5 | The beginner gets discouraged in the first sessions | 🎤 | Med / **High** | Engineered early wins, octave folding, wide tolerances, no red, process praise, hidden scores until L2 |
| R6 | Vocal strain from over-practice or high notes | 🎤 | Low–Med / High | Health rules H1–H9 enforced in code; conservative strain proxy |
| R7 | Estimated catalog ranges are wrong → bad recommendations | 💻🎤 | High / Med | 2-semitone margin, chart-derived overrides, 👎 feedback, the "range estimated" badge |
| R8 | API key exposure in the browser | 🏗️ | Low / Med | Strict CSP, no third-party scripts, spend-limited key, local-only storage, template default |
| R9 | Copyright: lyrics in charts, audio, video | 🏗️ | Med / High | Never ship or commit them; user-supplied only; `.gitignore` rules; catalog has numbers only; the YouTube player stays visible and unmodified |
| R10 | Storage eviction or "clear site data" wipes progress | 🏗️ | Med / High | `storage.persist()`, weekly export reminder, last-backup indicator in the header |
| R11 | Solo 8-week scope overrun | 💻 | High / Med | Musts first (weeks 1–5); Shoulds in weeks 6–7 with explicit cut lines (§13) |
| R12 | Safari quirks (AudioWorklet timing, OPFS) | 💻 | Med / Low | Best-effort support; Chrome-first |
| R13 | LLM summary says something inaccurate or discouraging | 🎤🏗️ | Low–Med / Med | Schema + guardrails + template fallback + rubric eval |

### 12.2 Open questions (none block the MVP)

| # | Question | Default until answered |
|---|---|---|
| Q1 | Show cents numbers in the main UI or only in Advanced view? | Advanced only (🎤 Coach) |
| Q2 | Notation default: letter names (C D E) or solfège (do re mi)? | Letter names, with a toggle |
| Q3 | Does the owner want an ear-training interval-naming track (E4) in the MVP? | Could, post-MVP |
| Q4 | Will the owner contribute chart-derived numbers back to the public catalog CSV? | Manual opt-in export of numbers only |
| Q5 | Which Ollama model to recommend in the README? | Decide after the eval-coach run |
| Q6 | Is any small set of self-written original practice songs (CC0) wanted for song mode without needing charts? | Nice to have; could reuse the P9 public-domain tunes |

### 12.3 Licensing review

| Item | Licence | Obligation for us (MIT project) | Status |
|---|---|---|---|
| This repo | **MIT** | — | D3 |
| pitchy | ISC-style permissive | Keep the notice | ✅ |
| signalsmith-stretch | MIT | Keep the notice | ✅ |
| @sqlite.org/sqlite-wasm | Apache-2.0 | Keep the notice; state changes if modified | ✅ |
| Kysely, Zod, React, Vite, Vitest, Playwright, fast-check | MIT / Apache-2.0 | Keep the notices | ✅ |
| Dexie (fallback) | Apache-2.0 | Keep the notice | ✅ |
| @anthropic-ai/sdk | MIT | Keep the notice; Anthropic API usage under the owner's own account terms | ✅ |
| allkaraoke (parser port) | MIT | Copy its copyright and permission notice into `THIRD_PARTY_NOTICES.md` and the file header | ✅ |
| vocalous/app (ideas) | MIT | Attribution appreciated if code is ported | ✅ |
| UltraSinger | MIT | Not distributed by us; user-run tool | ✅ |
| Performous | GPL-2.0-or-later | **No code copied**; ideas only | ✅ |
| vocal-range-viewer | **No licence** | **No code copied**; ideas only | ✅ |
| CREPE / Basic Pitch / Demucs | MIT / Apache-2.0 / MIT | Check the *model weights'* licence when adopted (C1/C2) | Later |
| Song metadata (titles, artists, years, keys, ranges) | Facts, not copyrightable | Don't copy curated databases wholesale; MusicBrainz core data is CC0 | ✅ |
| Lyrics, audio, charts | Copyrighted | **Never shipped or committed**; user-supplied, stays local | ✅ policy |
| YouTube embeds | YouTube API Terms of Service | Use the official IFrame API; don't hide, obscure or modify the player; no audio extraction | ✅ policy |
| Pitch eval datasets | Various (e.g. CC BY 4.0, research-only) | Download at eval time; don't redistribute; record the licences | ✅ policy |
| Fonts / icons | Choose OFL / MIT ones (e.g. Inter, Lucide) | Keep the notices | Later |

---

## 13. Milestone plan (8 weeks, solo, about 15–20 h/week)

> **💻 Senior Developer**

Each week ends with a working, deployed build on GitHub Pages and a short demo note in the PR.

| Week | Theme | Deliverables | Exit criteria |
|---|---|---|---|
| **1** | Foundations and the riskiest spikes | Repo scaffold (Vite/React/TS strict, ESLint, Vitest, Playwright, CI, Pages deploy). **Spike A:** SQLite-wasm SAH pool + Kysely in a worker on GitHub Pages **with a YouTube iframe on the same page**, without COOP/COEP → write ADR-0001 (keep or Dexie). **Spike B:** mic → AudioWorklet → pitchy → canvas line; fake-capture latency test; synthetic fixture generator + first accuracy run. | Live pitch line on the deployed site; latency test in CI; ADR-0001 merged |
| **2** | Audio check, tones, warm-ups, baseline | M1 mic setup and noise floor; M4 tone generator with timbre and mic gating; M5 warm-up cards (W1–W4); M6 baseline (P1 ×5 + E1 staircase); DB migrations v1, Repo contract tests; export/import (M13) | First-run journey J1 works end to end with the template wording reviewed by 🎤 |
| **3** | Range test and voice model | M7 range test (speaking probe, sirens, sustains, H2/H3 gates, strain proxy H5); range analysis + voice type; M8 keyboard strip; S8 Beta-posterior voice model (shared with the exercises) | Range test on fixtures yields the expected ranges; the owner completes a real range test |
| **4** | Exercises and progression | M9 exercise runner + P1–P6, E1–E3 as data; M10 progression engine (levels, adaptive difficulty, Today's Plan); M11 progress view (trends, heatmap, baseline comparison); H4 session cap | Owner does 3 real sessions; unlock rules covered by unit tests |
| **5** | Coaching summary (completes the **Musts**) | Stats builder; template provider (EN + Taglish); guardrails; Claude provider (SDK in the browser, structured output, fallbacks, Settings for the key and model); Ollama provider; eval-coach fixtures + runner; Privacy → "What we send" panel; M14 privacy e2e test | **All Musts done.** Template passes 100% of the guardrails; Claude ≥ 95% on fixtures |
| **6** | Recommender (**Should**) | S1 catalog CSV + schema + CI validation + build to `catalog.json` (seed ≥ 100 songs this week, 200 by week 8); S2 taste onboarding; S3 recommender (filter, transposition, buckets, explanations, priors, logistic taste model); property tests | Recommendations never violate fit (property tests green); the owner sees plausible buckets |
| **7** | Song practice (**Should**) | S4 UltraStar parser (port from allkaraoke with attribution) + range write-back; S5 local audio + signalsmith pitch shift + scoring + trouble-spot replay; S6 YouTube player sync + key offset; S7 latency calibration | A chart made with UltraSinger plays and scores; a ±3-semitone shift works without glitches |
| **8** | Hardening and release | Full pitch-accuracy run on the datasets; Firefox/Safari pass; accessibility (keyboard, contrast, reduced motion); backup reminder and last-backup indicator; README, UltraSinger guide, THIRD_PARTY_NOTICES; bug buffer | v0.1.0 tag; release checklist (incl. hardware loopback latency check) done |

**Cut lines if behind schedule (in order):**
1. S6 YouTube mode (keep local-file songs).
2. Pitch shift (songs in the original key only).
3. Taste onboarding (priors and thumbs only).
4. Ollama provider (Claude + template only).

The Musts are never cut; weeks 1–5 are protected.

**Dependencies:**
- The voice model (wk 3) feeds both progression (wk 4) and the recommender (wk 6).
- The stats builder (wk 5) depends on attempt and note_event storage (wk 2–4).
- The song scorer (wk 7) reuses the exercise scoring (wk 4).

---

*End of spec.*
