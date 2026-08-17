import type { Xorshift32 } from './rng';
import { TETROMINO_KEYS } from './tetromino';
import type { TetrominoKey } from './types';

/**
 * Seven-bag randomiser.
 *
 * Each of the seven tetrominoes appears exactly once per bag, so droughts are
 * bounded at 12 pieces instead of being unbounded. Pure random draws made an
 * already high-variance game (bombs, garbage) feel arbitrary; with the bag the
 * player can plan, and the remaining tension comes from the bombs.
 */
export class PieceBag {
  private bag: TetrominoKey[] = [];

  constructor(private readonly rng: Xorshift32) {}

  /** Draw the next piece, refilling and shuffling when the bag runs out. */
  next(): TetrominoKey {
    if (this.bag.length === 0) this.refill();
    return this.bag.pop() ?? 'I';
  }

  private refill(): void {
    const bag = [...TETROMINO_KEYS];
    // Fisher-Yates, driven by the simulation RNG so rewinds stay reproducible.
    for (let i = bag.length - 1; i > 0; i--) {
      const j = this.rng.int(i + 1);
      const a = bag[i];
      const b = bag[j];
      if (a === undefined || b === undefined) continue;
      bag[i] = b;
      bag[j] = a;
    }
    this.bag = bag;
  }

  reset(): void {
    this.bag = [];
  }

  /** Remaining contents, for the rewind history. */
  snapshot(): TetrominoKey[] {
    return [...this.bag];
  }

  restore(state: readonly TetrominoKey[]): void {
    this.bag = [...state];
  }
}
