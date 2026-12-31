const HEADER_BYTES = 44;

/** Encodes mono samples in [-1, 1] as a 16-bit PCM WAV file. Out-of-range samples are clamped. */
export function encodeWavPcm16(x: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = x.length * 2;
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  ascii(0, "RIFF");
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // channels
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);

  for (let n = 0; n < x.length; n++) {
    const sample = Math.max(-1, Math.min(1, x[n]!));
    view.setInt16(HEADER_BYTES + 2 * n, Math.round(sample * 32767), true);
  }
  return bytes;
}
