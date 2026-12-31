/** Schema for `data/catalog/songs.csv` (spec §7.1). Metadata only: no lyrics or audio. */
import { z } from "zod";
import { parseCsv } from "./csv.ts";
import genres from "./genres.json" with { type: "json" };

export const CATALOG_COLUMNS = [
  "id",
  "title",
  "artist",
  "year",
  "language",
  "origin",
  "genres",
  "ph_karaoke_popularity",
  "original_key",
  "melody_low_midi",
  "melody_high_midi",
  "tessitura_midi",
  "range_source",
  "max_interval_semitones",
  "sustained_high_notes",
  "bpm",
  "melisma",
  "youtube_karaoke_ids",
  "notes",
] as const;

export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A CSV cell where the empty string means "absent". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const numberCell = (pattern: RegExp, min: number, max: number) =>
  z
    .string()
    .regex(pattern, "must be a plain decimal number")
    .transform(Number)
    .pipe(z.number().min(min).max(max));

const int = (min: number, max: number) => numberCell(/^-?\d+$/, min, max);

const text = z
  .string()
  .min(1, "is required")
  .refine((s) => s === s.trim(), "has leading or trailing whitespace");

const genreList = z
  .string()
  .transform((s) => s.split(";"))
  .pipe(
    z
      .array(z.string().refine((g) => Object.hasOwn(genres, g), "is not a genre in genres.json"))
      .refine((list) => new Set(list).size === list.length, "has duplicates"),
  );

const videoLink = z
  .string()
  .regex(/^[A-Za-z0-9_-]{11}@-?\d+$/, "must be <11-character id>@<offset>")
  .transform((s) => {
    const [id = "", offset] = s.split("@");
    return { id, offset: Number(offset) };
  })
  .pipe(z.object({ id: z.string(), offset: z.number().min(-12).max(12) }));

const videoList = z
  .string()
  .transform((s) => s.split(";"))
  .pipe(z.array(videoLink));

export const songRowSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be a lowercase slug"),
    title: text,
    artist: text,
    year: int(1950, 2026),
    language: z.enum(["fil", "en", "fil;en"]),
    origin: z.string().regex(/^[A-Z]{2}$/, "must be a two-letter country code"),
    genres: genreList,
    ph_karaoke_popularity: int(1, 5),
    original_key: optional(z.string().regex(/^[A-G](#|b)?m?$/, "must look like C, F# or Bbm")),
    melody_low_midi: optional(int(36, 84)),
    melody_high_midi: optional(int(36, 84)),
    tessitura_midi: optional(numberCell(/^\d+(\.\d+)?$/, 36, 84)),
    range_source: optional(z.enum(["estimated", "chart", "verified"])),
    max_interval_semitones: optional(int(0, 24)),
    sustained_high_notes: optional(int(0, 50)),
    bpm: optional(int(40, 240)),
    melisma: optional(int(0, 2)),
    youtube_karaoke_ids: optional(videoList),
    notes: optional(z.string().refine((s) => [...s].length <= 200, "is over 200 characters")),
  })
  // Cross-field rules; these run once every cell is valid on its own.
  .superRefine((row, ctx) => {
    const fail = (field: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [field], message });
    const { melody_low_midi: low, melody_high_midi: high, tessitura_midi: tess } = row;

    const expectedId = slugify(`${row.artist} ${row.title}`);
    if (row.id !== expectedId) fail("id", `must be "${expectedId}" (from artist and title)`);

    if (low === undefined && high !== undefined) {
      fail("melody_low_midi", "is required with melody_high_midi");
    }
    if (high === undefined && low !== undefined) {
      fail("melody_high_midi", "is required with melody_low_midi");
    }
    if (low !== undefined && high !== undefined) {
      if (low >= high) fail("melody_high_midi", "must be above melody_low_midi");
      if (row.range_source === undefined) fail("range_source", "is required with a range");
      if (tess !== undefined && (tess < low || tess > high)) {
        fail("tessitura_midi", "must lie within the melody range");
      }
    } else {
      if (low === undefined && high === undefined && row.range_source !== undefined) {
        fail("range_source", "needs melody_low_midi and melody_high_midi");
      }
      if (tess !== undefined) fail("tessitura_midi", "needs a melody range");
    }
  });

export type SongRow = z.output<typeof songRowSchema>;

/** Validates a whole catalog file. Row numbers in errors are 1-based and count the header. */
export function validateCatalog(csvText: string): { rows: SongRow[]; errors: string[] } {
  const rows: SongRow[] = [];
  const errors: string[] = [];

  let table: string[][];
  try {
    table = parseCsv(csvText);
  } catch (e) {
    return { rows, errors: [e instanceof Error ? e.message : String(e)] };
  }

  const [header, ...records] = table;
  if (header?.join(",") !== CATALOG_COLUMNS.join(",")) {
    return { rows, errors: [`header must be exactly: ${CATALOG_COLUMNS.join(",")}`] };
  }

  const seen = new Set<string>();
  records.forEach((cells, i) => {
    const at = `row ${i + 2}`;
    if (cells.length !== CATALOG_COLUMNS.length) {
      errors.push(`${at}: has ${cells.length} fields, expected ${CATALOG_COLUMNS.length}`);
      return;
    }
    const raw = Object.fromEntries(CATALOG_COLUMNS.map((c, j) => [c, cells[j]]));
    const name = `${at} (${cells[0]})`;

    const result = songRowSchema.safeParse(raw);
    if (result.success) rows.push(result.data);
    else {
      for (const issue of result.error.issues) {
        errors.push(`${name}: ${String(issue.path[0])}: ${issue.message}`);
      }
    }

    const id = cells[0] ?? "";
    if (seen.has(id)) errors.push(`${name}: id: duplicate`);
    seen.add(id);
  });

  return { rows, errors };
}
