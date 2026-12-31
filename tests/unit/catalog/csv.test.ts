import { describe, expect, test } from "vitest";
import { parseCsv, parseCsvRecords } from "../../../data/catalog/csv.ts";

describe("parseCsv", () => {
  test.each<[string, string, string[][]]>([
    [
      "LF rows",
      "a,b\nc,d",
      [
        ["a", "b"],
        ["c", "d"],
      ],
    ],
    [
      "CRLF rows",
      "a,b\r\nc,d\r\n",
      [
        ["a", "b"],
        ["c", "d"],
      ],
    ],
    ["a trailing newline", "a,b\n", [["a", "b"]]],
    ["a UTF-8 BOM", "\uFEFFa,b", [["a", "b"]]],
    ["quoted fields", '"a","b"', [["a", "b"]]],
    ["escaped quotes", '"say ""hi""",b', [['say "hi"', "b"]]],
    ["commas and newlines in quotes", '"a,b","c\nd\r\ne"', [["a,b", "c\nd\r\ne"]]],
    [
      "empty fields",
      "a,,\n,b,",
      [
        ["a", "", ""],
        ["", "b", ""],
      ],
    ],
    ["a quoted empty last field", 'a,""', [["a", ""]]],
    ["a lone quoted empty field", '""', [[""]]],
    ["empty input", "", []],
  ])("handles %s", (_name, text, expected) => {
    expect(parseCsv(text)).toEqual(expected);
  });

  test("rejects an unterminated quote, naming the line it opened on", () => {
    expect(() => parseCsv('a,b\n"c,d\n')).toThrow(/unterminated quote.*line 2/i);
  });

  test.each(['a"b,c', 'a,b"', '"a"b,c', 'a, "b"'])("rejects a stray quote in %j", (text) => {
    expect(() => parseCsv(text)).toThrow(/stray quote|after closing quote/i);
  });
});

describe("parseCsvRecords", () => {
  test("keys each row by the header", () => {
    expect(parseCsvRecords("a,b\n1,\n")).toEqual([{ a: "1", b: "" }]);
  });

  test("returns no records for a header-only or empty file", () => {
    expect(parseCsvRecords("a,b\n")).toEqual([]);
    expect(parseCsvRecords("")).toEqual([]);
  });

  test.each(["a,b\n1,2\n3\n", "a,b\n1,2\n3,4,5\n"])("names the row with a bad field count", (t) => {
    expect(() => parseCsvRecords(t)).toThrow(/row 3/i);
  });
});
