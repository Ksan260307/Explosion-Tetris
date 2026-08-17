/**
 * Xorshift32 PRNG with entropy harvesting.
 *
 * The simulation is deterministic given a seed: the same seed and the same
 * sequence of draws always produce the same run. Environmental noise (pointer
 * movement, key codes) is folded into the state via {@link Xorshift32.injectNoise}
 * so that live play stays unpredictable without sacrificing replayability.
 */
export class Xorshift32 {
  private static readonly FALLBACK_SEED = 123456789;

  private state: number;

  constructor(seed: number = Xorshift32.FALLBACK_SEED) {
    this.state = seed >>> 0 || Xorshift32.FALLBACK_SEED;
  }

  /** Next float in [0, 1). */
  next(): number {
    let s = this.state;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.state = s;
    return (s >>> 0) / 4294967296;
  }

  /** Fold an external observation into the generator state. */
  injectNoise(noiseValue: number): void {
    if (!Number.isFinite(noiseValue)) return;
    this.state = (this.state + Math.floor(noiseValue * 1000)) >>> 0;
    if (this.state === 0) this.state = Xorshift32.FALLBACK_SEED;
  }

  /** Integer in [0, max). */
  int(max: number): number {
    return Math.floor(this.next() * max);
  }

  /** Float in [min, max). */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Uniform pick from a non-empty array. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('Xorshift32.pick: empty array');
    return items[this.int(items.length)] as T;
  }
}
