/** Shared domain types for the game core. */

export type TetrominoKey = 'I' | 'J' | 'L' | 'O' | 'S' | 'T' | 'Z';

/** A tetromino shape as a row-major matrix of 0/1 cells. */
export type Matrix = number[][];

/** Position of the armed cell within a piece's own shape matrix. */
export interface BombPos {
  r: number;
  c: number;
}

/** A tetromino in flight, in board coordinates. */
export interface Piece {
  key: TetrominoKey;
  shape: Matrix;
  colorIdx: number;
  x: number;
  y: number;
  bombPos: BombPos | null;
  /**
   * Remaining fuse in ms for an armed piece, or null when unarmed. The fuse
   * runs from the moment the piece spawns — while it falls and while it sits
   * in hold — so stashing a bomb buys position, never time.
   */
  fuseMs: number | null;
}

/** A piece waiting in the queue, before it is given a shape and position. */
export interface QueuedPiece {
  key: TetrominoKey;
  /** Fuse the piece will spawn with, or null if it is not a bomb. */
  fuseMs: number | null;
}

/** The decoded form of one bit-packed board cell. */
export interface Cell {
  colorIdx: number;
  isBomb: boolean;
  isClearing: boolean;
  /** Remaining fuse in milliseconds (quantised to 10ms by the packing). */
  timeLeft: number;
  /** Vertical render offset in pixels, used for the settle animation. */
  yOffset: number;
}

/** High-level state machine phase. */
export const Phase = {
  Ready: 'ready',
  Playing: 'playing',
  Clearing: 'clearing',
  Garbage: 'garbage',
  GameOver: 'game_over',
} as const;

export type Phase = (typeof Phase)[keyof typeof Phase];

export type Difficulty = 'easy' | 'normal' | 'hard' | 'chaos';

/** Every rebindable player action. */
export type InputAction =
  'left' | 'right' | 'down' | 'rotate' | 'drop' | 'hold' | 'pause' | 'settings' | 'rewind';
