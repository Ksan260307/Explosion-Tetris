import {
  BLOCK_SIZE,
  CELL_COUNT,
  COLS,
  DANGER_ZONE_ROWS,
  GARBAGE_COLOR_IDX,
  ROWS,
} from './constants';
import type { Cell, Matrix } from './types';

/**
 * Bit layout of one packed cell (0 means empty):
 *
 * ```
 *  bits  0-3   colour index (1-9)
 *  bit   4     armed bomb flag
 *  bit   5     clearing flag
 *  bits  6-21  fuse, in 10ms units (0-65535)
 *  bits 22-31  render y-offset in px, biased by +512 (0-1023)
 * ```
 */
export function packCell(
  colorIdx: number,
  isBomb: boolean,
  timeLeft: number,
  isClearing: boolean,
  yOffset: number,
): number {
  if (colorIdx === 0) return 0;
  const fuse = Math.min(65535, Math.max(0, Math.floor((timeLeft || 0) / 10)));
  const offset = Math.min(1023, Math.max(0, Math.floor(yOffset) + 512));
  return (
    ((colorIdx & 0xf) |
      ((isBomb ? 1 : 0) << 4) |
      ((isClearing ? 1 : 0) << 5) |
      ((fuse & 0xffff) << 6) |
      ((offset & 0x3ff) << 22)) >>>
    0
  );
}

export function unpackCell(value: number): Cell | null {
  if (value === 0) return null;
  return {
    colorIdx: value & 0xf,
    isBomb: ((value >>> 4) & 0x1) === 1,
    isClearing: ((value >>> 5) & 0x1) === 1,
    timeLeft: ((value >>> 6) & 0xffff) * 10,
    yOffset: ((value >>> 22) & 0x3ff) - 512,
  };
}

/** Result of ticking every armed bomb on the board for one frame. */
export interface BombTickResult {
  /** How many bombs reached zero this frame. */
  explodedCount: number;
  /** Board indices caught in the 3x3 blast radii. */
  blastCells: number[];
}

/**
 * The playfield: a bit-packed structure-of-arrays over a single `Uint32Array`.
 *
 * All mutation of the grid lives here, so the game loop never touches raw
 * bits and the whole thing can be snapshotted with one array copy.
 */
export class Board {
  readonly cells: Uint32Array;

  constructor(cells?: Uint32Array) {
    this.cells = cells ? new Uint32Array(cells) : new Uint32Array(CELL_COUNT);
  }

  static indexOf(row: number, col: number): number {
    return row * COLS + col;
  }

  /** Raw packed value, normalised so index math never yields `undefined`. */
  raw(idx: number): number {
    return this.cells[idx] ?? 0;
  }

  at(row: number, col: number): number {
    return this.raw(row * COLS + col);
  }

  cellAt(idx: number): Cell | null {
    return unpackCell(this.raw(idx));
  }

  setRaw(idx: number, value: number): void {
    this.cells[idx] = value;
  }

  set(row: number, col: number, value: number): void {
    this.cells[row * COLS + col] = value;
  }

  clear(): void {
    this.cells.fill(0);
  }

  copyFrom(other: Board | Uint32Array): void {
    this.cells.set(other instanceof Board ? other.cells : other);
  }

  snapshot(): Uint32Array {
    return new Uint32Array(this.cells);
  }

  /** Board indices of every occupied cell. */
  occupiedIndices(): number[] {
    const result: number[] = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      if (this.raw(i) !== 0) result.push(i);
    }
    return result;
  }

  /** True if the shape at (x, y) would leave the field or overlap a block. */
  collides(x: number, y: number, shape: Matrix): boolean {
    for (let r = 0; r < shape.length; r++) {
      const row = shape[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue;
        const newX = x + c;
        const newY = y + r;
        if (newX < 0 || newX >= COLS || newY >= ROWS) return true;
        if (newY >= 0 && this.raw(newY * COLS + newX) !== 0) return true;
      }
    }
    return false;
  }

  /** Lowest y the shape can reach from (x, y) — the hard-drop landing row. */
  dropDistance(x: number, y: number, shape: Matrix): number {
    let distance = 0;
    while (!this.collides(x, y + distance + 1, shape)) distance++;
    return distance;
  }

  isDangerZoneOccupied(): boolean {
    for (let r = 0; r < DANGER_ZONE_ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (this.at(r, c) !== 0) return true;
      }
    }
    return false;
  }

  isTopRowOccupied(): boolean {
    for (let c = 0; c < COLS; c++) {
      if (this.at(0, c) !== 0) return true;
    }
    return false;
  }

  /** Ease settling blocks back to their resting position. */
  advanceSettleOffsets(deltaTime: number): void {
    for (let i = 0; i < CELL_COUNT; i++) {
      const value = this.raw(i);
      if (value === 0) continue;
      const cell = unpackCell(value);
      if (!cell || cell.yOffset >= 0) continue;
      const yOffset = Math.min(0, cell.yOffset + deltaTime * 0.4);
      this.cells[i] = packCell(cell.colorIdx, cell.isBomb, cell.timeLeft, cell.isClearing, yOffset);
    }
  }

  /** Rows that are completely filled, ordered bottom-up. */
  findFullRows(): number[] {
    const full: number[] = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      let isFull = true;
      for (let c = 0; c < COLS; c++) {
        if (this.at(r, c) === 0) {
          isFull = false;
          break;
        }
      }
      if (isFull) full.push(r);
    }
    return full;
  }

  /** Flag every cell of a row so the renderer can flash it. */
  markRowClearing(row: number): void {
    for (let c = 0; c < COLS; c++) {
      const idx = row * COLS + c;
      const cell = this.cellAt(idx);
      if (!cell) continue;
      this.cells[idx] = packCell(cell.colorIdx, cell.isBomb, cell.timeLeft, true, cell.yOffset);
    }
  }

  /**
   * Delete the given rows and let everything above fall into the gap, seeding a
   * negative y-offset so the drop animates rather than snapping.
   */
  removeRows(rows: readonly number[]): void {
    const cleared = new Set(rows);
    // Destination row -> how far its contents fell, recorded during compaction
    // so the animation offset is exact rather than inferred afterwards.
    const fallDistance = new Map<number, number>();

    let writeRow = ROWS - 1;
    for (let readRow = ROWS - 1; readRow >= 0; readRow--) {
      if (cleared.has(readRow)) continue;
      if (writeRow !== readRow) {
        for (let c = 0; c < COLS; c++) {
          this.cells[writeRow * COLS + c] = this.at(readRow, c);
        }
        fallDistance.set(writeRow, writeRow - readRow);
      }
      writeRow--;
    }
    for (let r = writeRow; r >= 0; r--) {
      for (let c = 0; c < COLS; c++) this.cells[r * COLS + c] = 0;
    }

    for (const [row, distance] of fallDistance) {
      for (let c = 0; c < COLS; c++) {
        const idx = row * COLS + c;
        const cell = this.cellAt(idx);
        if (!cell) continue;
        this.cells[idx] = packCell(
          cell.colorIdx,
          cell.isBomb,
          cell.timeLeft,
          false,
          -distance * BLOCK_SIZE,
        );
      }
    }
  }

  /** Let floating blocks fall straight down after an explosion carved holes. */
  collapseColumns(): void {
    for (let c = 0; c < COLS; c++) {
      let writeRow = ROWS - 1;
      for (let readRow = ROWS - 1; readRow >= 0; readRow--) {
        const value = this.at(readRow, c);
        if (value === 0) continue;
        if (writeRow !== readRow) {
          const cell = unpackCell(value);
          if (cell) {
            this.cells[writeRow * COLS + c] = packCell(
              cell.colorIdx,
              cell.isBomb,
              cell.timeLeft,
              cell.isClearing,
              (readRow - writeRow) * BLOCK_SIZE,
            );
          }
          this.cells[readRow * COLS + c] = 0;
        }
        writeRow--;
      }
    }
  }

  /**
   * Push one garbage row up from the bottom, leaving a gap at `gapCol`.
   *
   * The caller supplies the column so that every row in one wave shares it.
   * Re-rolling the gap per row (as the original did) scatters holes down the
   * stack and makes the garbage effectively impossible to clear.
   *
   * Callers must check {@link isTopRowOccupied} first — a full top row means
   * the rise would push blocks out of the field.
   */
  riseGarbageRow(gapCol: number): void {
    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS; c++) {
        this.cells[r * COLS + c] = this.at(r + 1, c);
      }
    }
    for (let c = 0; c < COLS; c++) {
      this.cells[(ROWS - 1) * COLS + c] =
        c === gapCol ? 0 : packCell(GARBAGE_COLOR_IDX, false, 0, false, 0);
    }
  }

  /**
   * Tick every fuse. Bombs that hit zero are reported with their 3x3 blast
   * radius; the caller decides what to do with the affected cells.
   */
  tickBombs(deltaTime: number): BombTickResult {
    const blast = new Set<number>();
    let explodedCount = 0;

    for (let i = 0; i < CELL_COUNT; i++) {
      const value = this.raw(i);
      if (value === 0) continue;
      const cell = unpackCell(value);
      if (!cell?.isBomb) continue;

      const timeLeft = cell.timeLeft - deltaTime;
      if (timeLeft > 0) {
        this.cells[i] = packCell(cell.colorIdx, true, timeLeft, cell.isClearing, cell.yOffset);
        continue;
      }

      explodedCount++;
      const r = Math.floor(i / COLS);
      const c = i % COLS;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) blast.add(nr * COLS + nc);
        }
      }
    }

    return { explodedCount, blastCells: [...blast] };
  }
}
