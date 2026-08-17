import type { Phase, Piece, QueuedPiece, TetrominoKey } from '../core/types';

/** One frame of fully restorable simulation state. */
export interface Snapshot {
  board: Uint32Array;
  score: number;
  level: number;
  lines: number;
  combo: number;
  explosions: number;
  linesTowardForgiveness: number;
  bonusTimer: number;
  defuseChain: number;
  pendingDefuses: number;
  pendingGarbage: number;
  garbageGapCol: number;
  isGameOver: boolean;
  isPlaying: boolean;
  isPaused: boolean;
  phase: Phase;
  dropTimer: number;
  lockTimer: number;
  clearAnimTimer: number;
  linesToClear: number[];
  nextQueue: QueuedPiece[];
  bag: TetrominoKey[];
  heldPiece: QueuedPiece | null;
  canHold: boolean;
  currentPiece: Piece | null;
}

/**
 * Fixed-capacity ring buffer of past frames.
 *
 * The original implementation used `Array.shift()` on every frame once full,
 * which is O(n) per frame; a ring buffer makes both push and pop O(1) and keeps
 * allocation flat.
 */
export class RingBuffer<T> {
  private readonly items: (T | undefined)[];
  private head = 0;
  private length = 0;

  constructor(readonly capacity: number) {
    if (capacity <= 0) throw new Error('RingBuffer: capacity must be positive');
    this.items = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.length;
  }

  get isEmpty(): boolean {
    return this.length === 0;
  }

  /** Append, overwriting the oldest entry once at capacity. */
  push(item: T): void {
    this.items[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.length < this.capacity) this.length++;
  }

  /** Remove and return the most recent entry. */
  pop(): T | undefined {
    if (this.length === 0) return undefined;
    this.head = (this.head - 1 + this.capacity) % this.capacity;
    const item = this.items[this.head];
    this.items[this.head] = undefined;
    this.length--;
    return item;
  }

  clear(): void {
    this.items.fill(undefined);
    this.head = 0;
    this.length = 0;
  }
}
