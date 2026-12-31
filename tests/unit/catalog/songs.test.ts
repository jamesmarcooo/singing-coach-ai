import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseCsvRecords } from "../../../data/catalog/csv.ts";
import { validateCatalog } from "../../../data/catalog/schema.ts";

const text = readFileSync(new URL("../../../data/catalog/songs.csv", import.meta.url), "utf8");
const { rows, errors } = validateCatalog(text);
const records = parseCsvRecords(text);
const share = (matches: (row: (typeof rows)[number]) => boolean) =>
  rows.filter(matches).length / rows.length;

describe("data/catalog/songs.csv", () => {
  test("passes the schema", () => {
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("has unique ids", () => {
    expect(new Set(records.map((r) => r.id)).size).toBe(records.length);
  });

  test("keeps notes to 200 characters", () => {
    expect(records.filter((r) => [...(r.notes ?? "")].length > 200)).toEqual([]);
  });

  // Seed rules: ranges are hand estimates and no video links ship with the seed.
  test("marks no range as chart or verified", () => {
    expect(records.filter((r) => !["", "estimated"].includes(r.range_source ?? ""))).toEqual([]);
  });

  test("has no YouTube ids", () => {
    expect(records.filter((r) => r.youtube_karaoke_ids !== "")).toEqual([]);
  });

  test("has at least 180 songs", () => {
    expect(rows.length).toBeGreaterThanOrEqual(180);
  });

  test("is at least 40% Filipino-language", () => {
    expect(share((r) => r.language !== "en")).toBeGreaterThanOrEqual(0.4);
  });

  test("is at least 40% English", () => {
    expect(share((r) => r.language === "en")).toBeGreaterThanOrEqual(0.4);
  });

  test("is at least 50% from 2005-2020", () => {
    expect(share((r) => r.year >= 2005 && r.year <= 2020)).toBeGreaterThanOrEqual(0.5);
  });
});
