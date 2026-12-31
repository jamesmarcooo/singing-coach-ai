import type { EngineFrame } from "../../domain/pitch/engine";

/** Fixed-capacity ring of the most recent frames, oldest first in toArray(). */
export class FrameRing {
  private readonly buf: (EngineFrame | undefined)[];
  private next = 0;
  private size = 0;

  constructor(readonly capacity: number) {
    this.buf = new Array<EngineFrame | undefined>(capacity);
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
    this.buf.fill(undefined);
    this.next = 0;
    this.size = 0;
  }
}
