import { BLOCK_SIZE } from '../core/constants';
import type { Xorshift32 } from '../core/rng';
import type { GameEvent } from '../game/events';
import { FloatingTextLayer } from './floatingText';
import { ParticleSystem } from './particles';

export interface HardDropTrail {
  col: number;
  startRow: number;
  endRow: number;
  width: number;
  colorIdx: number;
  life: number;
}

const FRAME_MS = 16.6;
const TRAIL_FADE_PER_FRAME = 0.08;
const FLASH_FADE_PER_FRAME = 0.03;

/**
 * Visual feedback driven entirely by game events.
 *
 * Keeping screen shake, flashes and particles here means the simulation can
 * stay pure while the presentation still reacts to every explosion.
 */
export class EffectsLayer {
  readonly particles: ParticleSystem;
  readonly floatingTexts = new FloatingTextLayer();

  shakeTimer = 0;
  flashStrength = 0;
  trail: HardDropTrail | null = null;

  constructor(rng: Xorshift32) {
    this.particles = new ParticleSystem(rng);
  }

  /** Translate a game event into visual feedback. Unrelated events are ignored. */
  handle(event: GameEvent): void {
    switch (event.type) {
      case 'burst':
        this.particles.burst(
          event.col * BLOCK_SIZE + BLOCK_SIZE / 2,
          event.row * BLOCK_SIZE + BLOCK_SIZE / 2,
          event.colorIdx,
          event.count,
        );
        break;
      case 'floatingText':
        this.floatingTexts.add(
          event.col * BLOCK_SIZE + BLOCK_SIZE / 2,
          event.row * BLOCK_SIZE,
          event.text,
          event.color,
        );
        break;
      case 'clearParticles':
        this.particles.clear();
        break;
      case 'shake':
        this.shakeTimer = Math.max(this.shakeTimer, event.ms);
        break;
      case 'flash':
        this.flashStrength = Math.max(this.flashStrength, event.strength);
        break;
      case 'hardDropTrail':
        this.trail = {
          col: event.col,
          startRow: event.startRow,
          endRow: event.endRow,
          width: event.width,
          colorIdx: event.colorIdx,
          life: 1,
        };
        break;
      case 'started':
        this.reset();
        break;
      default:
        break;
    }
  }

  reset(): void {
    this.particles.clear();
    this.floatingTexts.clear();
    this.shakeTimer = 0;
    this.flashStrength = 0;
    this.trail = null;
  }

  update(deltaTime: number): void {
    const frames = deltaTime / FRAME_MS;
    this.particles.update(deltaTime);
    this.floatingTexts.update(deltaTime);

    if (this.shakeTimer > 0) this.shakeTimer -= deltaTime;
    if (this.flashStrength > 0) {
      this.flashStrength = Math.max(0, this.flashStrength - FLASH_FADE_PER_FRAME * frames);
    }
    if (this.trail) {
      this.trail.life -= frames * TRAIL_FADE_PER_FRAME;
      if (this.trail.life <= 0) this.trail = null;
    }
  }
}
