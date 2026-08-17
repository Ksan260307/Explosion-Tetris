import { colorOf } from '../core/constants';
import { TETROMINOS } from '../core/tetromino';
import type { TetrominoKey } from '../core/types';

const PREVIEW_SIZE = 72;
const PREVIEW_BLOCK = 14;
const PREVIEW_BG = '#050505';
const DISABLED_COLOR = '#666';

/** Renders the small HOLD / NEXT piece previews. */
export class PreviewRenderer {
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PreviewRenderer: 2D canvas context unavailable');
    this.ctx = ctx;
  }

  draw(key: TetrominoKey | null, options: { enabled?: boolean; armed?: boolean } = {}): void {
    const { enabled = true, armed = false } = options;
    const { ctx } = this;

    ctx.fillStyle = PREVIEW_BG;
    ctx.fillRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    if (!key) return;

    const def = TETROMINOS[key];
    const shape = def.shape;
    const color = enabled ? colorOf(def.colorIdx) : DISABLED_COLOR;
    const width = shape[0]?.length ?? 0;
    const originX = (PREVIEW_SIZE - width * PREVIEW_BLOCK) / 2;
    const originY = (PREVIEW_SIZE - shape.length * PREVIEW_BLOCK) / 2;

    let firstCell: { r: number; c: number } | null = null;
    for (let r = 0; r < shape.length; r++) {
      const row = shape[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue;
        firstCell ??= { r, c };
        const x = originX + c * PREVIEW_BLOCK;
        const y = originY + r * PREVIEW_BLOCK;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, PREVIEW_BLOCK, PREVIEW_BLOCK);
        ctx.strokeStyle = '#000';
        ctx.strokeRect(x, y, PREVIEW_BLOCK, PREVIEW_BLOCK);
      }
    }

    if (!armed || !firstCell) return;
    ctx.fillStyle = 'red';
    ctx.beginPath();
    ctx.arc(
      originX + firstCell.c * PREVIEW_BLOCK + PREVIEW_BLOCK / 2,
      originY + firstCell.r * PREVIEW_BLOCK + PREVIEW_BLOCK / 2,
      PREVIEW_BLOCK / 4,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}
