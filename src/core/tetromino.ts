import { COLS } from './constants';
import type { Matrix, BombPos, Piece, TetrominoKey } from './types';
import type { Xorshift32 } from './rng';

interface TetrominoDef {
  readonly shape: readonly (readonly number[])[];
  readonly colorIdx: number;
}

export const TETROMINOS: Readonly<Record<TetrominoKey, TetrominoDef>> = {
  I: { shape: [[1, 1, 1, 1]], colorIdx: 1 },
  J: {
    shape: [
      [1, 0, 0],
      [1, 1, 1],
    ],
    colorIdx: 2,
  },
  L: {
    shape: [
      [0, 0, 1],
      [1, 1, 1],
    ],
    colorIdx: 3,
  },
  O: {
    shape: [
      [1, 1],
      [1, 1],
    ],
    colorIdx: 4,
  },
  S: {
    shape: [
      [0, 1, 1],
      [1, 1, 0],
    ],
    colorIdx: 5,
  },
  T: {
    shape: [
      [0, 1, 0],
      [1, 1, 1],
    ],
    colorIdx: 6,
  },
  Z: {
    shape: [
      [1, 1, 0],
      [0, 1, 1],
    ],
    colorIdx: 7,
  },
};

export const TETROMINO_KEYS = Object.keys(TETROMINOS) as TetrominoKey[];

/** Wall-kick offsets tried, in order, when a rotation is blocked. */
export const ROTATION_KICKS: readonly number[] = [0, -1, 1, -2, 2];

/** Deep copy of a shape matrix, so pieces never share row references. */
export function cloneShape(shape: readonly (readonly number[])[]): Matrix {
  return shape.map((row) => [...row]);
}

/** Rotate a matrix 90° clockwise. */
export function rotateMatrix(matrix: Matrix): Matrix {
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  const result: Matrix = [];
  for (let c = 0; c < cols; c++) {
    const rotatedRow = new Array<number>(rows).fill(0);
    for (let r = 0; r < rows; r++) {
      rotatedRow[rows - 1 - r] = matrix[r]?.[c] ?? 0;
    }
    result.push(rotatedRow);
  }
  return result;
}

/**
 * Map a bomb cell through a clockwise rotation, mirroring {@link rotateMatrix}.
 *
 * `rotated` has one row per original column, so the original row count is the
 * width of a rotated row. Using the rotated matrix's own row count here (the
 * original *width*) is off by one for every non-square piece, which silently
 * moved the bomb onto an empty cell and disarmed it.
 */
export function rotateBombPos(bombPos: BombPos, rotated: Matrix): BombPos {
  const originalRows = rotated[0]?.length ?? 0;
  return { r: bombPos.c, c: originalRows - 1 - bombPos.r };
}

/** List every filled cell of a shape. */
export function filledCells(shape: Matrix): BombPos[] {
  const cells: BombPos[] = [];
  for (let r = 0; r < shape.length; r++) {
    const row = shape[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      if (row[c]) cells.push({ r, c });
    }
  }
  return cells;
}

/**
 * Build a spawn-ready piece. Passing a fuse arms one random filled cell; pass
 * null for an ordinary piece.
 */
export function createPiece(
  key: TetrominoKey,
  rng: Xorshift32,
  fuseMs: number | null = null,
): Piece {
  const def = TETROMINOS[key];
  const shape = cloneShape(def.shape);
  let bombPos: BombPos | null = null;
  if (fuseMs !== null) {
    const cells = filledCells(shape);
    bombPos = cells.length > 0 ? rng.pick(cells) : null;
  }
  return {
    key,
    shape,
    colorIdx: def.colorIdx,
    x: Math.floor(COLS / 2) - Math.floor((shape[0]?.length ?? 0) / 2),
    y: 0,
    bombPos,
    fuseMs: bombPos ? fuseMs : null,
  };
}

/** Structural copy of a piece, used by the rewind history buffer. */
export function clonePiece(piece: Piece): Piece {
  return {
    key: piece.key,
    shape: cloneShape(piece.shape),
    colorIdx: piece.colorIdx,
    x: piece.x,
    y: piece.y,
    bombPos: piece.bombPos ? { ...piece.bombPos } : null,
    fuseMs: piece.fuseMs,
  };
}
