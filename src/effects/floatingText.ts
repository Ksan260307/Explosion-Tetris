interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  vy: number;
}

const FRAME_MS = 16.6;
const FADE_PER_FRAME = 0.025;
const RISE_PER_FRAME = -0.6;

/** Short-lived score popups that drift upward and fade out. */
export class FloatingTextLayer {
  private items: FloatingText[] = [];

  add(x: number, y: number, text: string, color: string): void {
    this.items.push({ x, y, text, color, life: 1, vy: RISE_PER_FRAME });
  }

  clear(): void {
    this.items = [];
  }

  update(deltaTime: number): void {
    const frames = deltaTime / FRAME_MS;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (!item) continue;
      item.y += item.vy * frames;
      item.life -= frames * FADE_PER_FRAME;
      if (item.life <= 0) this.items.splice(i, 1);
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    ctx.font = '10px "Press Start 2P"';
    ctx.textAlign = 'center';
    for (const item of this.items) {
      ctx.globalAlpha = Math.max(0, item.life);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, item.x, item.y);
    }
    ctx.globalAlpha = 1;
  }
}
