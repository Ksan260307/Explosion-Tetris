import { colorOf, SPARK_COLOR_IDX } from '../core/constants';
import { floatToFp, fpToFloat, mulFp } from '../core/fixedPoint';
import type { Xorshift32 } from '../core/rng';

const MAX_PARTICLES = 256;
/** x, y, vx, vy, colorIdx, maxAge, age */
const STRIDE = 7;
const PARTICLE_MAX_AGE = 170;
const PARTICLE_SIZE = 3;
/** Reference frame time in ms; velocities are authored per 60fps frame. */
const FRAME_MS = 16.67;

/**
 * Zero-allocation particle pool.
 *
 * Positions and velocities live in one flat `Int32Array` in 16.16 fixed point,
 * so a burst never allocates and motion is reproducible frame to frame.
 */
export class ParticleSystem {
  private readonly data = new Int32Array(MAX_PARTICLES * STRIDE);
  private count = 0;

  constructor(private readonly rng: Xorshift32) {}

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0;
  }

  private spawn(x: number, y: number, colorIdx: number): void {
    if (this.count >= MAX_PARTICLES) return;
    const i = this.count * STRIDE;
    this.data[i] = floatToFp(x);
    this.data[i + 1] = floatToFp(y);
    this.data[i + 2] = floatToFp((this.rng.next() - 0.5) * 11);
    this.data[i + 3] = floatToFp((this.rng.next() - 0.5) * 11);
    this.data[i + 4] = colorIdx;
    this.data[i + 5] = floatToFp(PARTICLE_MAX_AGE + this.rng.next() * 40);
    this.data[i + 6] = 0;
    this.count++;
  }

  /** Emit `count` coloured particles plus one spark each. */
  burst(x: number, y: number, colorIdx: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      this.spawn(x, y, colorIdx);
      this.spawn(x, y, SPARK_COLOR_IDX);
    }
  }

  update(deltaTime: number): void {
    const dtFp = floatToFp(deltaTime / FRAME_MS);
    const dtRawFp = floatToFp(deltaTime);
    const frictionFp = floatToFp(0.96);
    const data = this.data;
    let alive = 0;

    for (let p = 0; p < this.count; p++) {
      const i = p * STRIDE;
      const age = (data[i + 6] ?? 0) + dtRawFp;
      if (age >= (data[i + 5] ?? 0)) continue;

      const vx = data[i + 2] ?? 0;
      const vy = data[i + 3] ?? 0;
      data[i] = (data[i] ?? 0) + mulFp(vx, dtFp);
      data[i + 1] = (data[i + 1] ?? 0) + mulFp(vy, dtFp);
      data[i + 2] = mulFp(vx, frictionFp);
      data[i + 3] = mulFp(vy, frictionFp);
      data[i + 6] = age;

      if (alive !== p) {
        const target = alive * STRIDE;
        for (let j = 0; j < STRIDE; j++) data[target + j] = data[i + j] ?? 0;
      }
      alive++;
    }
    this.count = alive;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (let p = 0; p < this.count; p++) {
      const i = p * STRIDE;
      const maxAge = this.data[i + 5] ?? 1;
      const life = Math.max(0, 1 - (this.data[i + 6] ?? 0) / maxAge);
      if (life <= 0) continue;
      ctx.globalAlpha = life;
      ctx.fillStyle = colorOf(this.data[i + 4] ?? 0);
      ctx.fillRect(
        fpToFloat(this.data[i] ?? 0),
        fpToFloat(this.data[i + 1] ?? 0),
        PARTICLE_SIZE,
        PARTICLE_SIZE,
      );
    }
    ctx.globalAlpha = 1;
  }
}
