/** Board geometry and palette constants. */

export const COLS = 10;
export const ROWS = 20;
export const BLOCK_SIZE = 30;
export const CELL_COUNT = ROWS * COLS;

export const CANVAS_WIDTH = COLS * BLOCK_SIZE;
export const CANVAS_HEIGHT = ROWS * BLOCK_SIZE;

/** Rows at the top that count as the dead zone. */
export const DANGER_ZONE_ROWS = 2;

/**
 * Palette index 0 means "empty" and is never rendered, so the slot is a
 * placeholder. Indices 1-7 are the tetromino colours, 8 is garbage, 9 is the
 * explosion spark colour.
 */
export const COLOR_PALETTE: readonly string[] = [
  '#000000',
  '#00ffff',
  '#2563eb',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#a855f7',
  '#ef4444',
  '#6b7280',
  '#ffaa00',
];

/** Garbage rows use the neutral grey so they read as "not yours". */
export const GARBAGE_COLOR_IDX = 8;
export const SPARK_COLOR_IDX = 9;

/** Palette lookup that never returns `undefined` for an out-of-range index. */
export function colorOf(idx: number): string {
  return COLOR_PALETTE[idx] ?? '#ffffff';
}
