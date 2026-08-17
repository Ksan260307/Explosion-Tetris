import { describe, expect, it } from 'vitest';
import { Board, packCell, unpackCell } from '../src/core/board';
import { BLOCK_SIZE, COLS, GARBAGE_COLOR_IDX, ROWS } from '../src/core/constants';

/** Fill an entire row with plain blocks. */
function fillRow(board: Board, row: number, exceptCol?: number): void {
  for (let c = 0; c < COLS; c++) {
    if (c === exceptCol) continue;
    board.set(row, c, packCell(4, false, 0, false, 0));
  }
}

describe('cell packing', () => {
  it('round-trips every field', () => {
    const packed = packCell(7, true, 4560, true, -120);
    const cell = unpackCell(packed);
    expect(cell).toEqual({
      colorIdx: 7,
      isBomb: true,
      isClearing: true,
      timeLeft: 4560,
      yOffset: -120,
    });
  });

  it('treats colour index 0 as empty', () => {
    expect(packCell(0, true, 5000, true, 0)).toBe(0);
    expect(unpackCell(0)).toBeNull();
  });

  it('quantises the fuse to 10ms steps', () => {
    const cell = unpackCell(packCell(1, true, 4567, false, 0));
    expect(cell?.timeLeft).toBe(4560);
  });

  it('clamps out-of-range offsets instead of corrupting neighbouring bits', () => {
    const high = unpackCell(packCell(1, false, 0, false, 5000));
    const low = unpackCell(packCell(1, false, 0, false, -5000));
    expect(high?.colorIdx).toBe(1);
    expect(high?.yOffset).toBe(511);
    expect(low?.yOffset).toBe(-512);
  });

  it('stays within an unsigned 32-bit integer', () => {
    const packed = packCell(15, true, 655_350, true, 511);
    expect(packed).toBeGreaterThanOrEqual(0);
    expect(packed).toBeLessThanOrEqual(0xffffffff);
  });
});

describe('Board.collides', () => {
  const shape = [[1, 1, 1, 1]];

  it('reports the side and floor walls', () => {
    const board = new Board();
    expect(board.collides(-1, 0, shape)).toBe(true);
    expect(board.collides(COLS - 3, 0, shape)).toBe(true);
    expect(board.collides(0, ROWS, shape)).toBe(true);
    expect(board.collides(0, 0, shape)).toBe(false);
  });

  it('allows a piece to sit above the ceiling', () => {
    const board = new Board();
    expect(board.collides(0, -2, shape)).toBe(false);
  });

  it('detects occupied cells', () => {
    const board = new Board();
    board.set(5, 3, packCell(1, false, 0, false, 0));
    expect(board.collides(0, 5, shape)).toBe(true);
    expect(board.collides(4, 5, shape)).toBe(false);
  });
});

describe('Board.dropDistance', () => {
  it('measures the gap to the floor', () => {
    const board = new Board();
    expect(board.dropDistance(0, 0, [[1]])).toBe(ROWS - 1);
  });

  it('stops on top of a stack', () => {
    const board = new Board();
    board.set(ROWS - 1, 0, packCell(1, false, 0, false, 0));
    expect(board.dropDistance(0, 0, [[1]])).toBe(ROWS - 2);
  });
});

describe('Board line handling', () => {
  it('finds full rows bottom-up', () => {
    const board = new Board();
    fillRow(board, ROWS - 1);
    fillRow(board, ROWS - 3);
    expect(board.findFullRows()).toEqual([ROWS - 1, ROWS - 3]);
  });

  it('ignores rows with a gap', () => {
    const board = new Board();
    fillRow(board, ROWS - 1, 4);
    expect(board.findFullRows()).toEqual([]);
  });

  it('drops the stack down when a row is removed', () => {
    const board = new Board();
    fillRow(board, ROWS - 1);
    board.set(ROWS - 2, 0, packCell(6, false, 0, false, 0));

    board.removeRows([ROWS - 1]);

    expect(board.at(ROWS - 2, 0)).toBe(0);
    const landed = board.cellAt(Board.indexOf(ROWS - 1, 0));
    expect(landed?.colorIdx).toBe(6);
    // Seeded with a negative offset so the fall animates.
    expect(landed?.yOffset).toBe(-BLOCK_SIZE);
  });

  it('clears the animation flag on surviving blocks', () => {
    const board = new Board();
    fillRow(board, ROWS - 1);
    board.set(ROWS - 2, 0, packCell(6, false, 0, true, 0));
    board.removeRows([ROWS - 1]);
    expect(board.cellAt(Board.indexOf(ROWS - 1, 0))?.isClearing).toBe(false);
  });

  it('marks a row as clearing without changing its contents', () => {
    const board = new Board();
    fillRow(board, ROWS - 1);
    board.markRowClearing(ROWS - 1);
    for (let c = 0; c < COLS; c++) {
      const cell = board.cellAt(Board.indexOf(ROWS - 1, c));
      expect(cell?.isClearing).toBe(true);
      expect(cell?.colorIdx).toBe(4);
    }
  });
});

describe('Board.collapseColumns', () => {
  it('drops floating blocks to the floor', () => {
    const board = new Board();
    board.set(2, 3, packCell(5, false, 0, false, 0));
    board.collapseColumns();
    expect(board.at(2, 3)).toBe(0);
    expect(board.cellAt(Board.indexOf(ROWS - 1, 3))?.colorIdx).toBe(5);
  });

  it('preserves stacking order within a column', () => {
    const board = new Board();
    board.set(1, 0, packCell(1, false, 0, false, 0));
    board.set(5, 0, packCell(2, false, 0, false, 0));
    board.collapseColumns();
    expect(board.cellAt(Board.indexOf(ROWS - 1, 0))?.colorIdx).toBe(2);
    expect(board.cellAt(Board.indexOf(ROWS - 2, 0))?.colorIdx).toBe(1);
  });
});

describe('Board.riseGarbageRow', () => {
  it('pushes the stack up and adds a row with exactly one gap', () => {
    const board = new Board();
    board.set(ROWS - 1, 0, packCell(3, false, 0, false, 0));

    board.riseGarbageRow(4);

    expect(board.cellAt(Board.indexOf(ROWS - 2, 0))?.colorIdx).toBe(3);
    expect(board.at(ROWS - 1, 4)).toBe(0);
    let gaps = 0;
    for (let c = 0; c < COLS; c++) if (board.at(ROWS - 1, c) === 0) gaps++;
    expect(gaps).toBe(1);
  });

  it('keeps the gap aligned across a wave so the stack stays clearable', () => {
    const board = new Board();
    for (let i = 0; i < 4; i++) board.riseGarbageRow(6);

    // A single vertical column of four fills every hole in the wave.
    for (let r = ROWS - 4; r < ROWS; r++) {
      expect(board.at(r, 6)).toBe(0);
    }
    board.set(ROWS - 1, 6, packCell(1, false, 0, false, 0));
    expect(board.findFullRows()).toEqual([ROWS - 1]);
  });

  it('uses the neutral garbage colour and never emits a bomb', () => {
    const board = new Board();
    for (let i = 0; i < 5; i++) board.riseGarbageRow(2);
    for (const idx of board.occupiedIndices()) {
      const cell = board.cellAt(idx);
      expect(cell?.isBomb).toBe(false);
      expect(cell?.colorIdx).toBe(GARBAGE_COLOR_IDX);
    }
  });
});

describe('Board.tickBombs', () => {
  it('counts down without exploding while the fuse remains', () => {
    const board = new Board();
    board.set(10, 5, packCell(1, true, 5000, false, 0));
    const result = board.tickBombs(1000);
    expect(result.explodedCount).toBe(0);
    expect(board.cellAt(Board.indexOf(10, 5))?.timeLeft).toBe(4000);
  });

  it('reports the 3x3 blast radius when the fuse expires', () => {
    const board = new Board();
    board.set(10, 5, packCell(1, true, 50, false, 0));
    const result = board.tickBombs(100);
    expect(result.explodedCount).toBe(1);
    expect(result.blastCells).toHaveLength(9);
    expect(result.blastCells).toContain(Board.indexOf(9, 4));
    expect(result.blastCells).toContain(Board.indexOf(11, 6));
  });

  it('clips the blast radius at the board edge', () => {
    const board = new Board();
    board.set(0, 0, packCell(1, true, 10, false, 0));
    const result = board.tickBombs(100);
    expect(result.blastCells).toHaveLength(4);
  });

  it('does not double-count overlapping blasts', () => {
    const board = new Board();
    board.set(10, 5, packCell(1, true, 10, false, 0));
    board.set(10, 6, packCell(1, true, 10, false, 0));
    const result = board.tickBombs(100);
    expect(result.explodedCount).toBe(2);
    expect(new Set(result.blastCells).size).toBe(result.blastCells.length);
  });
});

describe('Board settle animation', () => {
  it('eases offsets back to zero and stops there', () => {
    const board = new Board();
    board.set(5, 5, packCell(1, false, 0, false, -30));
    board.advanceSettleOffsets(16);
    expect(board.cellAt(Board.indexOf(5, 5))?.yOffset).toBeCloseTo(-24, 0);
    board.advanceSettleOffsets(10_000);
    expect(board.cellAt(Board.indexOf(5, 5))?.yOffset).toBe(0);
  });
});

describe('Board danger zone', () => {
  it('flags occupancy in the top two rows only', () => {
    const board = new Board();
    expect(board.isDangerZoneOccupied()).toBe(false);
    board.set(2, 0, packCell(1, false, 0, false, 0));
    expect(board.isDangerZoneOccupied()).toBe(false);
    board.set(1, 0, packCell(1, false, 0, false, 0));
    expect(board.isDangerZoneOccupied()).toBe(true);
  });
});

describe('Board snapshots', () => {
  it('are independent copies', () => {
    const board = new Board();
    board.set(0, 0, packCell(1, false, 0, false, 0));
    const snapshot = board.snapshot();
    board.set(0, 0, 0);
    expect(snapshot[0]).not.toBe(0);
    board.copyFrom(snapshot);
    expect(board.at(0, 0)).not.toBe(0);
  });
});
