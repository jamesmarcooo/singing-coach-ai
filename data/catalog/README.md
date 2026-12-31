# Song catalog

`songs.csv` is the song catalog the recommender works from (spec §7). It holds **metadata only**:
titles, artists, years, genres, keys, ranges and difficulty numbers.

> **No lyrics. No audio. No chart content.** Not a line of lyrics, not even a short snippet in
> `notes`. Song facts (title, artist, year, key, range) aren't copyrightable; lyrics, audio and
> UltraStar charts are. Charts and audio stay on the user's own device and are never committed.

## Files

| File | What it is |
|---|---|
| `songs.csv` | One row per song (RFC 4180 CSV, UTF-8, comma-separated, a header row) |
| `genres.json` | The controlled genre vocabulary. Keys are the genre ids used in `songs.csv`; values are labels |
| `schema.ts` | The Zod schema for a row, plus `validateCatalog()` for the whole file |
| `csv.ts` | A small RFC 4180 parser (no dependency) |

`tests/unit/catalog/songs.test.ts` validates every row on each `npm test`, so CI rejects a row that
breaks the rules below.

## Columns

The columns are those of spec §7.1, in this order. An empty cell means "unknown" or "not set".

| Column | Required | Meaning |
|---|---|---|
| `id` | yes | `slug(artist + " " + title)`: lowercase ASCII, accents stripped, apostrophes dropped, every other run of non-alphanumerics becomes `-`. Example: `eraserheads-ang-huling-el-bimbo`. Must be unique and must match the artist and title exactly |
| `title` | yes | Song title as released |
| `artist` | yes | Primary credited artist. A duet partner or featured singer goes in `notes` |
| `year` | yes | Year of the **original** release (1950–2026), not of a later single, video or reissue |
| `language` | yes | `fil`, `en` or `fil;en` (mixed Filipino and English lyrics). OPM sung in English is `en` |
| `origin` | yes | Two-letter country code of the artist: `PH`, `US`, `UK`, `CA`, `IE`, `AU`, … |
| `genres` | yes | One or more ids from `genres.json`, separated by `;`, e.g. `opm;opm-rock;ballad` |
| `ph_karaoke_popularity` | yes | 1–5: the contributor's judgement of how much of a Philippine videoke staple it is (5 = everyone knows it) |
| `original_key` | no | `C`, `F#`, `Bb`, `Am`, `C#m`, … |
| `melody_low_midi`, `melody_high_midi` | no | Lowest and highest lead-vocal notes in the original key, as MIDI numbers (C4 = 60), 36–84, low < high. Both or neither |
| `tessitura_midi` | no | Duration-weighted median pitch. Leave empty unless it came from a chart |
| `range_source` | with a range | `estimated`, `chart` or `verified` (see below). Set if and only if the two range cells are set |
| `max_interval_semitones` | no | Largest melodic jump, 0–24 |
| `sustained_high_notes` | no | Notes held ≥ 1 s within the top 3 semitones of the song's range |
| `bpm` | no | Tempo, 40–240 |
| `melisma` | no | Runs and riffs: 0 none, 1 some, 2 a lot. Hard for beginners |
| `youtube_karaoke_ids` | no | `videoId@offset` list separated by `;` (offset = semitones vs the original key). Links only |
| `notes` | no | Short free text (≤ 200 characters), e.g. "Female lead" or "Duet with …". **No lyrics** |

## Range sources and the safety margin

- **`estimated`**: a contributor's estimate from listening or a reference sheet. Because it can be
  off, the recommender keeps a **2-semitone safety margin** on both ends (spec D9/D10, §7.2): a song
  only "fits" when `low + transpose ≥ comfortable low + 2` and `high + transpose ≤ comfortable high − 2`.
- **`chart`**: computed from an UltraStar chart the owner imported. No margin.
- **`verified`**: checked by hand against the recording. No margin.
- **Empty**: range unknown. The app treats the song as "range unknown until a chart is imported" and
  never guesses a fit for it.

Only write `estimated` in a contribution, unless you computed the numbers from a chart you made
yourself (`chart`) or checked them note by note (`verified`). Leaving the range empty is always
better than guessing.

## Contributing a row

1. Check the song isn't already in `songs.csv` (search for the id).
2. Make sure every fact is right: a real recording, the right credited artist, the original
   release year. If you aren't sure, leave the song out.
3. Fill the required columns. Fill optional ones only when you're reasonably confident.
4. Use genres from `genres.json`. To add a genre, add it there in the same PR, with a label.
5. Keep `notes` short, factual and kind. The feedback wording rules (spec §3.4) apply, and lyrics
   are never allowed.
6. Run `npm test` (or `npx vitest run tests/unit/catalog`) and open a PR.
