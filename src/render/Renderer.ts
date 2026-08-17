import { BLOCK_SIZE, CELL_COUNT, COLS, DANGER_ZONE_ROWS, ROWS, colorOf } from '../core/constants';
import type { Xorshift32 } from '../core/rng';
import type { BombPos, Matrix } from '../core/types';
import type { EffectsLayer } from '../effects/EffectsLayer';
import type { Game } from '../game/Game';
import type { Settings } from '../settings/settings';

const GRID_COLOR = '#1f2937';
const BACKGROUND = '#0a0a0a';
const GHOST_ALPHA = 0.15;
/** Fuse threshold (ms) below which a bomb jitters and flashes red. */
const BOMB_ALERT_MS = 5000;
const BOMB_URGENT_MS = 3000;

export interface RendererDeps {
  canvas: HTMLCanvasElement;
  game: Game;
  effects: EffectsLayer;
  getSettings: () => Settings;
  rng: Xorshift32;
}

/** Canvas painter for the playfield. Reads state, never mutates it. */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly canvas: HTMLCanvasElement;
  private readonly game: Game;
  private readonly effects: EffectsLayer;
  private readonly getSettings: () => Settings;
  private readonly rng: Xorshift32;

  constructor(deps: RendererDeps) {
    const ctx = deps.canvas.getContext('2d');
    if (!ctx) throw new Error('Renderer: 2D canvas context unavailable');
    this.ctx = ctx;
    this.canvas = deps.canvas;
    this.game = deps.game;
    this.effects = deps.effects;
    this.getSettings = deps.getSettings;
    this.rng = deps.rng;
  }

  draw(): void {
    const { ctx, canvas, game, effects } = this;
    const now = performance.now();

    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();

    if (game.isRewinding) {
      ctx.filter = `hue-rotate(${Math.floor(this.rng.next() * 360)}deg) invert(80%) sepia(40%)`;
      ctx.globalAlpha = 0.8 + this.rng.next() * 0.2;
    } else if (game.isGameOver) {
      ctx.filter = 'grayscale(100%) contrast(120%) brightness(40%)';
    }

    if (effects.shakeTimer > 0) {
      ctx.translate((this.rng.next() - 0.5) * 8, (this.rng.next() - 0.5) * 8);
    }

    this.drawGrid();
    this.drawDangerZone();
    this.drawBoard(now);
    this.drawTrail();
    this.drawActivePiece(now);

    effects.particles.draw(ctx);

    if (game.bonusTimeActive && !game.isRewinding) {
      ctx.fillStyle = `rgba(180, 50, 255, ${0.08 + 0.05 * Math.sin(now / 120)})`;
      ctx.fillRect(-10, -10, canvas.width + 20, canvas.height + 20);
    }

    if (effects.flashStrength > 0 && !game.isRewinding) {
      ctx.fillStyle = `rgba(255, 50, 50, ${effects.flashStrength})`;
      ctx.fillRect(-10, -10, canvas.width + 20, canvas.height + 20);
    }

    if (game.isRewinding) this.drawRewindGlitch();

    effects.floatingTexts.draw(ctx);
    ctx.restore();
  }

  private drawGrid(): void {
    const { ctx, canvas } = this;
    ctx.strokeStyle = GRID_COLOR;
    ctx.lineWidth = 1;
    for (let r = 0; r <= ROWS; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * BLOCK_SIZE);
      ctx.lineTo(canvas.width, r * BLOCK_SIZE);
      ctx.stroke();
    }
    for (let c = 0; c <= COLS; c++) {
      ctx.beginPath();
      ctx.moveTo(c * BLOCK_SIZE, 0);
      ctx.lineTo(c * BLOCK_SIZE, canvas.height);
      ctx.stroke();
    }
  }

  private drawDangerZone(): void {
    if (!this.getSettings().showDangerZone || !this.game.board.isDangerZoneOccupied()) return;
    const { ctx, canvas } = this;
    const y = DANGER_ZONE_ROWS * BLOCK_SIZE;
    ctx.fillStyle = 'rgba(255, 80, 80, 0.08)';
    ctx.fillRect(0, 0, canvas.width, y);
    ctx.strokeStyle = 'rgba(255, 80, 80, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  private drawBoard(now: number): void {
    const board = this.game.board;
    for (let i = 0; i < CELL_COUNT; i++) {
      const cell = board.cellAt(i);
      if (!cell) continue;
      this.drawBlock(i % COLS, Math.floor(i / COLS), colorOf(cell.colorIdx), now, {
        isBomb: cell.isBomb,
        timeLeft: cell.timeLeft,
        isClearing: cell.isClearing,
        yOffset: cell.yOffset,
      });
    }
  }

  private drawTrail(): void {
    const trail = this.effects.trail;
    const piece = this.game.currentPiece;
    if (!trail || trail.life <= 0 || this.game.isRewinding || !piece) return;

    const { ctx } = this;
    ctx.globalAlpha = trail.life * 0.4;
    for (let c = 0; c < trail.width; c++) {
      const columnFilled = piece.shape.some((row) => Boolean(row[c]));
      if (!columnFilled) continue;
      const gradient = ctx.createLinearGradient(
        0,
        trail.startRow * BLOCK_SIZE,
        0,
        trail.endRow * BLOCK_SIZE,
      );
      gradient.addColorStop(0, 'transparent');
      gradient.addColorStop(1, colorOf(trail.colorIdx));
      ctx.fillStyle = gradient;
      ctx.fillRect(
        (trail.col + c) * BLOCK_SIZE,
        trail.startRow * BLOCK_SIZE,
        BLOCK_SIZE,
        (trail.endRow - trail.startRow) * BLOCK_SIZE,
      );
    }
    ctx.globalAlpha = 1;
  }

  private drawActivePiece(now: number): void {
    const piece = this.game.currentPiece;
    if (!piece || this.game.isGameOver) return;

    const ghostRow = this.game.getGhostRow();
    const color = colorOf(piece.colorIdx);
    if (ghostRow !== null) {
      this.drawShape(piece.x, ghostRow, piece.shape, color, now, null, null, GHOST_ALPHA);
    }
    this.drawShape(piece.x, piece.y, piece.shape, color, now, piece.bombPos, piece.fuseMs, 1);
  }

  private drawShape(
    originX: number,
    originY: number,
    shape: Matrix,
    color: string,
    now: number,
    bombPos: BombPos | null,
    fuseMs: number | null,
    alpha: number,
  ): void {
    for (let r = 0; r < shape.length; r++) {
      const row = shape[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        if (!row[c] || originY + r < 0) continue;
        const isBomb = bombPos?.r === r && bombPos.c === c;
        this.drawBlock(originX + c, originY + r, color, now, {
          isBomb,
          // The fuse runs from spawn, so the falling piece shows the real count.
          timeLeft: isBomb ? fuseMs : null,
          isClearing: false,
          yOffset: 0,
          alpha,
        });
      }
    }
  }

  private drawBlock(
    col: number,
    row: number,
    color: string,
    now: number,
    options: {
      isBomb: boolean;
      timeLeft: number | null;
      isClearing: boolean;
      yOffset: number;
      alpha?: number;
    },
  ): void {
    const { ctx } = this;
    const { isBomb, timeLeft, isClearing, yOffset, alpha = 1 } = options;
    let px = col * BLOCK_SIZE;
    let py = row * BLOCK_SIZE + yOffset;

    ctx.globalAlpha = 1;

    if (alpha < 1) {
      // Ghost: translucent fill plus outline.
      ctx.fillStyle = color;
      ctx.globalAlpha = GHOST_ALPHA;
      ctx.fillRect(px, py, BLOCK_SIZE, BLOCK_SIZE);
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 1, py + 1, BLOCK_SIZE - 2, BLOCK_SIZE - 2);
      ctx.globalAlpha = 1;
      return;
    }

    if (isClearing) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(Math.sin(now / 30) + 1) / 2 + 0.5})`;
    } else if (isBomb && timeLeft !== null && timeLeft < BOMB_ALERT_MS) {
      px += (this.rng.next() - 0.5) * 4;
      py += (this.rng.next() - 0.5) * 4;
      ctx.fillStyle = `rgba(255, 100, 100, ${(Math.sin(now / 50) + 1) / 2 + 0.5})`;
    } else {
      ctx.fillStyle = color;
    }

    ctx.fillRect(px, py, BLOCK_SIZE, BLOCK_SIZE);

    // Bevel: light top-left, dark bottom-right.
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(px, py, BLOCK_SIZE, 4);
    ctx.fillRect(px, py, 4, BLOCK_SIZE);
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.fillRect(px, py + BLOCK_SIZE - 4, BLOCK_SIZE, 4);
    ctx.fillRect(px + BLOCK_SIZE - 4, py, 4, BLOCK_SIZE);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.strokeRect(px, py, BLOCK_SIZE, BLOCK_SIZE);

    if (!isBomb) return;

    ctx.fillStyle = 'red';
    ctx.beginPath();
    ctx.arc(px + BLOCK_SIZE / 2, py + BLOCK_SIZE / 2, BLOCK_SIZE / 4, 0, Math.PI * 2);
    ctx.fill();

    if (timeLeft === null) return;
    const urgent = timeLeft < BOMB_URGENT_MS;
    ctx.fillStyle = urgent ? (Math.floor(now / 100) % 2 === 0 ? 'yellow' : 'white') : 'white';
    ctx.font = `${urgent ? '14px' : '12px'} "Press Start 2P"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.ceil(timeLeft / 1000)), px + BLOCK_SIZE / 2, py + BLOCK_SIZE / 2 + 2);
  }

  private drawRewindGlitch(): void {
    const { ctx, canvas } = this;
    ctx.fillStyle = `rgba(255, 255, 255, ${this.rng.next() * 0.1})`;
    ctx.fillRect(0, this.rng.next() * canvas.height, canvas.width, this.rng.next() * 30);
    ctx.fillStyle = 'white';
    ctx.font = '22px "Press Start 2P"';
    ctx.textAlign = 'center';
    ctx.fillText('<< REWIND', canvas.width / 2, canvas.height / 2);
  }
}
