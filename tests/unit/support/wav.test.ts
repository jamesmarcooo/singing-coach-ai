import { describe, expect, test } from "vitest";
import { encodeWavPcm16 } from "../../support/wav";

const ascii = (bytes: Uint8Array, from: number) =>
  String.fromCharCode(...bytes.subarray(from, from + 4));

describe("encodeWavPcm16", () => {
  const wav = encodeWavPcm16(Float32Array.of(0, 0.5, -1, 2, -2), 48000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

  test("writes a mono 16-bit PCM header", () => {
    expect(ascii(wav, 0)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(ascii(wav, 8)).toBe("WAVE");
    expect(ascii(wav, 12)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(96000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36)).toBe("data");
    expect(view.getUint32(40, true)).toBe(10);
  });

  test("writes clamped little-endian samples", () => {
    expect(wav.length).toBe(44 + 2 * 5);
    const samples = [0, 1, 2, 3, 4].map((i) => view.getInt16(44 + 2 * i, true));
    expect(samples).toEqual([0, 16384, -32767, 32767, -32767]);
  });
});
