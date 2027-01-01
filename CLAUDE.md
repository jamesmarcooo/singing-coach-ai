# CLAUDE.md — Singing Coach AI

A local-first, browser-only singing coach for an adult beginner who believes he is "tone deaf".
It is a personal project and open source (MIT).

## Source of truth

- **Spec:** `docs/superpowers/specs/2026-12-30-singing-coach-ai-design.md`. Its §0 lists the binding decisions. Read the sections that bear on your task before changing code.
- **Plans:** `docs/superpowers/plans/`. One plan per milestone; tasks are executed in order.
- **Decisions:** `docs/adr/NNNN-title.md`. Any deviation from the spec needs an ADR (written by the `architect` agent) before code changes.

When the spec and the code disagree, stop and raise it. Don't silently pick one.

## Hard rules (never break these)

1. **Audio never leaves the device.** No uploads, no analytics, no third-party scripts. The only allowed external calls are:
   - the YouTube IFrame player, after the user opts in;
   - `api.anthropic.com`, carrying the `SessionStats` JSON only;
   - `localhost:11434` (Ollama).
2. **No copyrighted content in the repo:** no song audio, lyrics or UltraStar charts of real songs. Test charts must be written by us or be public domain. The song catalog holds metadata and numbers only.
3. **No backend.** It's a static site. Data lives in the browser (SQLite-wasm in a worker, behind the `Repo` interface).
4. **MIT-compatible code only.** Never copy code from GPL projects (e.g. Performous) or from unlicensed ones (e.g. vocal-range-viewer). Ported MIT code (e.g. from allkaraoke) keeps its notice in the file header and in `THIRD_PARTY_NOTICES.md`.
5. **Vocal-health rules (spec §3.5) are enforced in code**, not just in copy. Don't add features that push range, loudness or session length.
6. **Feedback wording rules (spec §3.4)** apply to every user-facing string, including the template and LLM coaching text.
   - Never use "tone deaf", "bad", "wrong", "terrible", "failure" or "can't sing".
   - Never use red for pitch feedback.
7. **Secrets:** never commit API keys. The owner's key lives only in the browser's local settings.

## Architecture in brief

- `src/audio/`: mic capture, AudioWorklet pitch detection (pitchy), tone generator, pitch shifter. Hot path, so no allocations in `process()`.
- `src/domain/`: pure TypeScript, no DOM, no I/O: pitch math, exercises (as JSON data), scoring, range analysis, voice model, progression, recommender, UltraStar parser, coaching (stats builder, template, guardrails, prompt).
- `src/providers/`: I/O adapters (Claude, Ollama).
- `src/db/`: DB worker, migrations, Kysely dialect, `SqliteRepo` / `DexieRepo`.
- `src/ui/`: React screens and components.
- Latency target: p95 ≤ 60 ms from voice to screen on desktop Chrome (spec §10).

## Workflow

- Use the superpowers skills: `brainstorming` → `writing-plans` → `subagent-driven-development` (or `executing-plans`).
- **One session = one milestone or feature**, on its own branch (`feat/…`, `fix/…`, `docs/…`, `chore/…`), ending in a PR. Run parallel sessions only for independent work, each in its own worktree.
- Sessions share context through the repo (spec, plans, ADRs, PR descriptions), not through chat.
- **Test-first:** write a failing test, make it pass, refactor. Domain logic needs unit tests. Recommender fit rules need property tests (fast-check).
- Keep commits small and focused, with an imperative subject line.
- Definition of done for a task:
  - tests pass, lint and typecheck are clean;
  - the `qa` agent has verified it;
  - for user-facing copy or learning logic, the `voice-coach` agent approved it;
  - the plan checkbox is ticked.

## Persona agents (`.claude/agents/`)

| Agent | Use it for | Writes |
|---|---|---|
| `architect` | Design questions, interfaces, trade-offs, licensing checks, ADRs, checking a plan or PR against the spec's architecture | `docs/` only |
| `developer` | Implementing a plan task test-first | `src/`, `tests/`, config |
| `qa` | Verifying a task or PR: runs the suites, writes missing tests, accuracy/latency/privacy checks, bug reports with repro steps | `tests/`, `tools/eval-*`, `tools/gen-fixtures` |
| `voice-coach` | Reviewing or authoring exercises, progression rules, UI copy, coaching prompts, template phrases and sample summaries against spec §3 | content files only (see its file) |

Typical loop for each plan task:
1. `developer` implements it.
2. `qa` verifies it.
3. `voice-coach` reviews, if the task touches anything the learner sees or how they learn.
4. `architect` is consulted only when a task needs a design decision or deviates from the spec.

## Commands

```bash
npm install
npm run dev          # Vite dev server (mic needs localhost or HTTPS)
npm test             # Vitest unit, accuracy and heap tests
npm run test:e2e     # Playwright (Chromium, fake mic input)
npm run lint
npm run typecheck
npm run format       # Prettier write
npm run build        # static build (GitHub Pages sets BASE_PATH)
npm run preview      # serve the built dist/
npm run fixtures     # generate synthetic test WAVs
```

In a container with a preinstalled Chromium: `PW_CHROMIUM_PATH=<path to chromium> npm run test:e2e -- --trace off`.

Debug URL flags (for e2e tests and manual checks; e.g. `http://localhost:5173/?debug=1&fast=1&seed=1#/baseline`):

- `?debug=1`: exposes `window.__scai` (`engine`, `tone`, `measureLatency`, and once the DB opens, `repo` and `sql` for row assertions). The other flags need it.
- `&fast=1`: shortens timed steps: each warm-up card and the result-screen cool-down last 1 s; the baseline hum capture and each pitch-match listening window last 1.5 s. In the range test the speaking probe lasts 2 s, the breath before each siren 0.3 s, each siren 3 s and each hold window 2.5 s, and its cool-down 1 s. Reference tones keep their length (1 s in the range test).
- `&seed=<n>`: seeds the PRNG (mulberry32) used for random choices, e.g. the listening check's base notes, so runs are repeatable. Without it they use the clock.
- `&singer=baritone|tenor|silent`: a debug-only fake singer replaces the mic, and the screens cue it at each step. `baritone`: comfortable 48–62, full 43–66, speaking 50. `tenor`: comfortable 52–67, full 48–70, speaking 55. `silent`: no voice.
