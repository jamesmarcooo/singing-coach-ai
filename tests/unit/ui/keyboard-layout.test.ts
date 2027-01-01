import { describe, expect, it } from "vitest";
import type { NoteStat } from "../../../src/domain/voice-model/model";
import { keyboardLayout, visibleSpan } from "../../../src/ui/keyboard/layout";

// Week 3 plan Task 8 (M8): the five cases for the keyboard strip's layout.

const FULL = { low: 43, high: 66 };
const COMFORTABLE = { low: 48, high: 62 };
const WIDTH = 480;

const layout = (stats?: ReadonlyMap<number, NoteStat>) =>
  keyboardLayout({
    ...visibleSpan(FULL),
    width: WIDTH,
    full: FULL,
    comfortable: COMFORTABLE,
    ...(stats ? { stats } : {}),
  });

const stat = (midi: number, alpha: number, beta: number): NoteStat => ({
  midi,
  alpha,
  beta,
  n: 1,
  sumAbsCents: 0,
  biasCents: 0,
  lastSeen: null,
});

describe("keyboardLayout", () => {
  it("shows the full range plus two semitones, clamped to 36–84, or 45–69 with no range", () => {
    const cells = layout();
    expect(cells.map((c) => c.midi)).toEqual(Array.from({ length: 28 }, (_, i) => 41 + i));
    expect(visibleSpan({ low: 37, high: 83 })).toEqual({ low: 36, high: 84 });
    expect(visibleSpan(null)).toEqual({ low: 45, high: 69 });
    // Every key sits inside the drawing, even with a black key at an end (F#2 to A#4).
    for (const full of [FULL, { low: 44, high: 68 }]) {
      const drawn = keyboardLayout({
        ...visibleSpan(full),
        width: WIDTH,
        full,
        comfortable: null,
      });
      for (const c of drawn) {
        expect(c.x).toBeGreaterThanOrEqual(-1e-9);
        expect(c.x + c.width).toBeLessThanOrEqual(WIDTH + 1e-9);
      }
    }
  });

  it("labels only the Cs and the ends of the full range", () => {
    const labels = layout()
      .filter((c) => c.label !== null)
      .map((c) => [c.midi, c.label]);
    expect(labels).toEqual([
      [43, "G2"],
      [48, "C3"],
      [60, "C4"],
      [66, "F#4"],
    ]);
  });

  it("makes the black keys the pitch classes 1, 3, 6, 8 and 10, narrower than the white", () => {
    const cells = layout();
    for (const c of cells) expect(c.black).toBe([1, 3, 6, 8, 10].includes(c.midi % 12));
    const white = cells.find((c) => !c.black)!;
    const black = cells.find((c) => c.black)!;
    expect(black.width).toBeLessThan(white.width);
    // Keys run left to right.
    for (let i = 1; i < cells.length; i++) expect(cells[i]!.x).toBeGreaterThan(cells[i - 1]!.x);
  });

  it("bands the keys by the comfortable and full ranges", () => {
    for (const c of layout()) {
      const expected =
        c.midi >= 48 && c.midi <= 62
          ? "comfortable"
          : c.midi >= 43 && c.midi <= 66
            ? "full"
            : "none";
      expect([c.midi, c.band]).toEqual([c.midi, expected]);
    }
    const bare = keyboardLayout({ low: 45, high: 69, width: WIDTH, full: null, comfortable: null });
    expect(bare.every((c) => c.band === "none")).toBe(true);
  });

  it("gives heat only to notes with α + β of 6 or more", () => {
    expect(layout().every((c) => c.heat === null)).toBe(true);
    const cells = layout(
      new Map([
        [50, stat(50, 4, 1)],
        [51, stat(51, 4.5, 1.5)],
        [52, stat(52, 2, 6)],
      ]),
    );
    const heat = (midi: number) => cells.find((c) => c.midi === midi)!.heat;
    expect(heat(50)).toBeNull();
    expect(heat(51)).toBe(0.75);
    expect(heat(52)).toBe(0.25);
    expect(heat(53)).toBeNull();
  });
});
