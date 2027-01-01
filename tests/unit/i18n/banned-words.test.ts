import { describe, expect, it } from "vitest";
import { en } from "../../../src/i18n/en";

// CLAUDE.md hard rule 6 and spec §3.4 / §3.5 H5: no user-facing string may use these words.
// Whole words, case-insensitive; function-valued entries are called with sample arguments so
// every branch of their wording is checked.
const BANNED = ["tone deaf", "bad", "wrong", "terrible", "failure", "can't sing", "straining"];

/** Sample arguments tried on every function-valued entry (numbers, nulls, booleans, strings). */
const SAMPLE_ARGS: readonly unknown[][] = [
  [0, 0, 0],
  [1, 5, 5],
  [3, 5, 5],
  [5, 5, 5],
  [12, 30, 30],
  [150, 1, 1],
  [null, null, null],
  [true, true, true],
  [false, false, false],
  ["A4", "B4", "C4"],
];

/** Every string reachable from `value`, with its key path. */
function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") {
    const out: [string, string][] = [];
    for (const args of SAMPLE_ARGS) {
      let text: unknown;
      try {
        text = (value as (...a: unknown[]) => unknown)(...args);
      } catch {
        continue;
      }
      out.push(...strings(text, `${path}(${args.map(String).join(", ")})`));
    }
    return out;
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  }
  return [];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Apostrophes may be straight or curly; a hyphen counts as a space ("tone-deaf").
const patterns = BANNED.map((w) => {
  const source = escape(w).replace("'", "['’]").replaceAll(" ", "[\\s-]+");
  return new RegExp(`\\b${source}\\b`, "i");
});

describe("en copy", () => {
  const all = strings(en, "");

  it("has strings to check, including function-valued ones", () => {
    expect(all.length).toBeGreaterThan(100);
    expect(all.some(([path]) => path.includes("("))).toBe(true);
  });

  it("never uses a banned word", () => {
    const hits = all.flatMap(([path, text]) =>
      patterns.filter((p) => p.test(text)).map((p) => `${path}: ${p.source} in "${text}"`),
    );
    expect(hits).toEqual([]);
  });

  it("the matcher is whole-word and case-insensitive", () => {
    const match = (text: string) => patterns.some((p) => p.test(text));
    expect(match("That was BAD")).toBe(true);
    expect(match("You can’t sing")).toBe(true);
    expect(match("Tone deaf")).toBe(true);
    expect(match("badge, wrongful? no: Baden")).toBe(false);
  });

  it("treats a hyphen as a space", () => {
    const match = (text: string) => patterns.some((p) => p.test(text));
    expect(match("You are not tone-deaf")).toBe(true);
    expect(match("a can't-sing day")).toBe(true);
    expect(match("a tone, deftly sung")).toBe(false);
  });
});
