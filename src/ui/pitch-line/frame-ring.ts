import { analysisSizes } from "../../audio/pitch-core";
import type { EngineFrame } from "../../domain/pitch/engine";

/** Extra history kept beyond what the line shows, in seconds. */
const MARGIN_SEC = 1;

/**
 * Frames in `historySec` (+ a 1 s margin) at the analyser's hop for `sampleRate`. The hop scales
 * with the rate (ADR-0002 D9), so this is about 375 frames per second at every rate.
 */
export function frameRingCapacity(sampleRate: number, historySec: number): number {
  const { hop } = analysisSizes(sampleRate);
  return Math.ceil(((historySec + MARGIN_SEC) * sampleRate) / hop);
}

/** Fixed-capacity ring of the most recent frames, oldest first in toArray(). */
export class FrameRing {
  private buf: (EngineFrame | undefined)[];
  private next = 0;
  private size = 0;
  private cleared = 0;

  constructor(private cap: number) {
    this.buf = new Array<EngineFrame | undefined>(cap);
  }

  /** How many times clear() has run (each Start): readers drop what they remember when it changes. */
  get clears(): number {
    return this.cleared;
  }

  get capacity(): number {
    return this.cap;
  }

  /** Changes the capacity, keeping the newest frames that fit. */
  resize(capacity: number): void {
    const kept = this.toArray().slice(-capacity);
    this.cap = capacity;
    this.buf = new Array<EngineFrame | undefined>(capacity);
    for (let i = 0; i < kept.length; i++) this.buf[i] = kept[i];
    this.size = kept.length;
    this.next = kept.length % capacity;
  }

  push(f: EngineFrame): void {
    this.buf[this.next] = f;
    this.next = (this.next + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }

  latest(): EngineFrame | null {
    if (this.size === 0) return null;
    return this.buf[(this.next - 1 + this.capacity) % this.capacity] ?? null;
  }

  toArray(): EngineFrame[] {
    const out: EngineFrame[] = [];
    const start = (this.next - this.size + this.capacity) % this.capacity;
    for (let i = 0; i < this.size; i++) out.push(this.buf[(start + i) % this.capacity]!);
    return out;
  }

  clear(): void {
    this.cleared++;
    this.buf.fill(undefined);
    this.next = 0;
    this.size = 0;
  }
}
