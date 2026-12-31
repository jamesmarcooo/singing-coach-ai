import { describe, expect, test } from "vitest";
import {
  CATALOG_COLUMNS,
  slugify,
  songRowSchema,
  validateCatalog,
} from "../../../data/catalog/schema.ts";

type Raw = Record<(typeof CATALOG_COLUMNS)[number], string>;

const empty = Object.fromEntries(CATALOG_COLUMNS.map((c) => [c, ""])) as Raw;

const minimal: Raw = {
  ...empty,
  id: "test-band-test-song",
  title: "Test Song",
  artist: "Test Band",
  year: "2010",
  language: "en",
  origin: "PH",
  genres: "pop",
  ph_karaoke_popularity: "3",
};

const full: Raw = {
  ...minimal,
  language: "fil;en",
  genres: "opm;alt-rock",
  original_key: "F#m",
  melody_low_midi: "48",
  melody_high_midi: "64",
  tessitura_midi: "57.5",
  range_source: "estimated",
  max_interval_semitones: "7",
  sustained_high_notes: "3",
  bpm: "126",
  melisma: "0",
  youtube_karaoke_ids: "abcDEF12_-3@0;zyxWVU98765@-3",
  notes: "A made-up note.",
};

const csv = (...rows: Raw[]) =>
  [CATALOG_COLUMNS.join(","), ...rows.map((r) => CATALOG_COLUMNS.map((c) => r[c]).join(","))].join(
    "\n",
  ) + "\n";

/** Fields named by the schema issues for a row. */
const failingFields = (row: Raw) => {
  const result = songRowSchema.safeParse(row);
  return result.success ? [] : result.error.issues.map((i) => String(i.path[0]));
};

test("columns are in the catalog order", () => {
  expect(CATALOG_COLUMNS.join(",")).toBe(
    "id,title,artist,year,language,origin,genres,ph_karaoke_popularity,original_key,melody_low_midi,melody_high_midi,tessitura_midi,range_source,max_interval_semitones,sustained_high_notes,bpm,melisma,youtube_karaoke_ids,notes",
  );
});

test.each([
  ["Plain White T's", "plain-white-ts"],
  ["Plain White T’s", "plain-white-ts"],
  ["Ben&Ben", "ben-ben"],
  ["Kahit Maputi Na Ang Buhok Ko", "kahit-maputi-na-ang-buhok-ko"],
  ["Señorita", "senorita"],
  ["  Café (Live)! ", "cafe-live"],
])("slugify(%j)", (input, expected) => {
  expect(slugify(input)).toBe(expected);
});

describe("songRowSchema", () => {
  test("accepts a minimal row, leaving optional cells undefined", () => {
    const row = songRowSchema.parse(minimal);
    expect(row).toMatchObject({ year: 2010, genres: ["pop"], ph_karaoke_popularity: 3 });
    for (const key of [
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
    ] as const) {
      expect(row[key]).toBeUndefined();
    }
  });

  test("accepts a full row with typed values", () => {
    expect(songRowSchema.parse(full)).toMatchObject({
      language: "fil;en",
      genres: ["opm", "alt-rock"],
      melody_low_midi: 48,
      melody_high_midi: 64,
      tessitura_midi: 57.5,
      melisma: 0,
      youtube_karaoke_ids: [
        { id: "abcDEF12_-3", offset: 0 },
        { id: "zyxWVU98765", offset: -3 },
      ],
    });
  });

  test.each<[keyof Raw, string]>([
    ["year", "1950"],
    ["year", "2026"],
    ["language", "fil"],
    ["original_key", "Bb"],
    ["tessitura_midi", "48"],
    ["tessitura_midi", "64"],
    ["max_interval_semitones", "24"],
    ["sustained_high_notes", "50"],
    ["bpm", "40"],
    ["melisma", "2"],
    ["youtube_karaoke_ids", "abcDEF12_-3@12"],
    ["notes", "x".repeat(200)],
  ])("accepts %s = %j", (field, value) => {
    expect(failingFields({ ...full, [field]: value })).toEqual([]);
  });

  test.each<[keyof Raw, string]>([
    ["id", ""],
    ["id", "Test-Band-Test-Song"],
    ["id", "test-band--test-song"],
    ["id", "some-other-slug"],
    ["title", ""],
    ["title", " Test Song"],
    ["artist", ""],
    ["artist", "Test Band "],
    ["year", ""],
    ["year", "1949"],
    ["year", "2027"],
    ["year", " 2010"],
    ["year", "2010.0"],
    ["year", "2.01e3"],
    ["language", ""],
    ["language", "tl"],
    ["language", "en;fil"],
    ["origin", ""],
    ["origin", "ph"],
    ["origin", "USA"],
    ["genres", ""],
    ["genres", "polka"],
    ["genres", "toString"],
    ["genres", "pop;pop"],
    ["genres", "pop;"],
    ["ph_karaoke_popularity", ""],
    ["ph_karaoke_popularity", "0"],
    ["ph_karaoke_popularity", "6"],
    ["ph_karaoke_popularity", "3.0"],
    ["original_key", "H"],
    ["original_key", "am"],
    ["original_key", "C major"],
    ["melody_low_midi", "35"],
    ["melody_low_midi", "48.0"],
    ["melody_high_midi", "85"],
    ["tessitura_midi", "35"],
    ["tessitura_midi", "47.5"],
    ["tessitura_midi", "64.5"],
    ["tessitura_midi", "5.75e1"],
    ["range_source", "guess"],
    ["max_interval_semitones", "25"],
    ["max_interval_semitones", "-1"],
    ["sustained_high_notes", "51"],
    ["bpm", "39"],
    ["bpm", "241"],
    ["melisma", "3"],
    ["youtube_karaoke_ids", "short@0"],
    ["youtube_karaoke_ids", "abcDEF12_-3"],
    ["youtube_karaoke_ids", "abcDEF12_-3@13"],
    ["youtube_karaoke_ids", "abcDEF12_-3@-13"],
    ["youtube_karaoke_ids", "abcDEF12_-3@1.5"],
    ["youtube_karaoke_ids", "abcDEF12_-3@0;"],
    ["notes", "x".repeat(201)],
  ])("rejects %s = %j", (field, value) => {
    expect(failingFields({ ...full, [field]: value })).toContain(field);
  });

  test("requires low < high", () => {
    const row = { ...full, tessitura_midi: "", melody_low_midi: "64", melody_high_midi: "64" };
    expect(failingFields(row)).toContain("melody_high_midi");
  });

  test.each<[string, Partial<Raw>, keyof Raw]>([
    ["low without high", { melody_high_midi: "", tessitura_midi: "" }, "melody_high_midi"],
    ["high without low", { melody_low_midi: "", tessitura_midi: "" }, "melody_low_midi"],
    ["a range without a source", { range_source: "" }, "range_source"],
    [
      "a source without a range",
      { melody_low_midi: "", melody_high_midi: "", tessitura_midi: "" },
      "range_source",
    ],
    [
      "a tessitura without a range",
      { melody_low_midi: "", melody_high_midi: "", range_source: "" },
      "tessitura_midi",
    ],
  ])("rejects %s", (_name, patch, field) => {
    expect(failingFields({ ...full, ...patch })).toContain(field);
  });
});

describe("validateCatalog", () => {
  test("returns typed rows and no errors for a valid file", () => {
    const { rows, errors } = validateCatalog(csv(minimal));
    expect(errors).toEqual([]);
    expect(rows.map((r) => r.id)).toEqual(["test-band-test-song"]);
  });

  test("rejects a header that differs from the columns", () => {
    const text = csv(minimal).replace("id,title", "title,id");
    expect(validateCatalog(text).errors).toEqual([expect.stringMatching(/header/i)]);
    expect(validateCatalog("").errors).toEqual([expect.stringMatching(/header/i)]);
  });

  test("names the row, id and field of each bad row, keeping the good ones", () => {
    const bad = { ...minimal, id: "test-band-other-song", title: "Other Song", bpm: "9" };
    const { rows, errors } = validateCatalog(csv(minimal, bad));
    expect(rows).toHaveLength(1);
    expect(errors).toEqual([expect.stringMatching(/row 3 \(test-band-other-song\): bpm:/)]);
  });

  test("rejects duplicate ids", () => {
    const { errors } = validateCatalog(csv(minimal, minimal));
    expect(errors).toEqual([expect.stringMatching(/row 3 \(test-band-test-song\): id: duplicate/)]);
  });

  test("reports a wrong field count and unparseable CSV as errors", () => {
    expect(validateCatalog(csv(minimal) + "a,b\n").errors).toEqual([
      expect.stringMatching(/row 3.*2 fields/),
    ]);
    expect(validateCatalog('"oops').errors).toEqual([expect.stringMatching(/unterminated/i)]);
  });
});
