import { colorOf } from '../core/constants';
import { TETROMINOS } from '../core/tetromino';
import type { QueuedPiece } from '../core/types';

const PREVIEW_BG = '#050505';
const DISABLED_COLOR = '#666';
/** Preview cell size as a fraction of the canvas, leaving a little margin. */
const CELL_RATIO = 0.19;

/** Renders the small HOLD / NEXT piece previews. */
export class PreviewRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly size: number;
  private readonly cell: number;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PreviewRenderer: 2D canvas context unavailable');
    this.ctx = ctx;
    this.size = canvas.width;
    this.cell = Math.max(4, Math.round(canvas.width * CELL_RATIO));
  }

  draw(piece: QueuedPiece | null, options: { enabled?: boolean } = {}): void {
    const { enabled = true } = options;
    const { ctx, size, cell } = this;

    ctx.fillStyle = PREVIEW_BG;
    ctx.fillRect(0, 0, size, size);
    if (!piece) return;

    const def = TETROMINOS[piece.key];
    const shape = def.shape;
    const color = enabled ? colorOf(def.colorIdx) : DISABLED_COLOR;
    const width = shape[0]?.length ?? 0;
    const originX = (size - width * cell) / 2;
    const originY = (size - shape.length * cell) / 2;

    let firstCell: { r: number; c: number } | null = null;
    for (let r = 0; r < shape.length; r++) {
      const row = shape[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue;
        firstCell ??= { r, c };
        const x = originX + c * cell;
        const y = originY + r * cell;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, cell, cell);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, cell, cell);
      }
    }

    if (piece.fuseMs === null || !firstCell) return;

    // Armed pieces get a bomb dot so the queue telegraphs incoming pressure.
    ctx.fillStyle = enabled ? 'red' : '#994444';
    ctx.beginPath();
    ctx.arc(
      originX + firstCell.c * cell + cell / 2,
      originY + firstCell.r * cell + cell / 2,
      Math.max(2, cell / 4),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}
