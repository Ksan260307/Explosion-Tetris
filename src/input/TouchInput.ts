import type { Game } from '../game/Game';
import type { Settings } from '../settings/settings';

/** Extra px a vertical swipe needs over the horizontal threshold. */
const VERTICAL_THRESHOLD_BONUS = 4;
/** Upward flick distance (px) that triggers a hard drop. */
const FLICK_DISTANCE = 40;
/** Maximum duration (ms) for a gesture to count as a flick. */
const FLICK_MAX_MS = 400;
/** Movement under this many px still counts as a tap. */
const TAP_SLOP = 10;

export interface TouchInputDeps {
  game: Game;
  getSettings: () => Settings;
  onUserGesture: () => void;
}

/**
 * Touch gestures on the playfield:
 * horizontal swipe moves, downward swipe soft-drops, upward flick hard-drops,
 * tap rotates and a two-finger tap holds.
 */
export class TouchInput {
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private moved = false;
  private startTime = 0;

  constructor(private readonly deps: TouchInputDeps) {}

  attach(canvas: HTMLCanvasElement): () => void {
    const onStart = (event: TouchEvent) => {
      this.handleStart(event);
    };
    const onMove = (event: TouchEvent) => {
      this.handleMove(event);
    };
    const onEnd = (event: TouchEvent) => {
      this.handleEnd(event);
    };

    canvas.addEventListener('touchstart', onStart, { passive: false });
    canvas.addEventListener('touchmove', onMove, { passive: false });
    canvas.addEventListener('touchend', onEnd, { passive: false });
    return () => {
      canvas.removeEventListener('touchstart', onStart);
      canvas.removeEventListener('touchmove', onMove);
      canvas.removeEventListener('touchend', onEnd);
    };
  }

  private get isInteractive(): boolean {
    const game = this.deps.game;
    return game.isPlaying && !game.isGameOver && !game.isPaused && !game.isRewinding;
  }

  private handleStart(event: TouchEvent): void {
    event.preventDefault();
    this.deps.onUserGesture();
    if (!this.isInteractive) return;

    if (event.touches.length >= 2) {
      this.deps.game.hold();
      this.moved = true;
      return;
    }

    const touch = event.touches[0];
    if (!touch) return;
    this.startX = touch.clientX;
    this.startY = touch.clientY;
    this.lastX = this.startX;
    this.lastY = this.startY;
    this.moved = false;
    this.startTime = Date.now();
  }

  private handleMove(event: TouchEvent): void {
    event.preventDefault();
    if (!this.isInteractive || event.touches.length >= 2) return;

    const touch = event.touches[0];
    if (!touch) return;

    const dx = touch.clientX - this.lastX;
    const dy = touch.clientY - this.lastY;
    const thresholdX = this.deps.getSettings().swipeSensitivity;
    const thresholdY = thresholdX + VERTICAL_THRESHOLD_BONUS;

    if (Math.abs(dx) > thresholdX) {
      this.deps.game.moveHorizontal(dx > 0 ? 1 : -1);
      this.lastX = touch.clientX;
      this.moved = true;
    }

    if (Math.abs(dy) > thresholdY) {
      if (dy > 0) this.deps.game.setSoftDropping(true);
      this.lastY = touch.clientY;
      this.moved = true;
    }
  }

  private handleEnd(event: TouchEvent): void {
    event.preventDefault();
    this.deps.game.setSoftDropping(false);
    if (!this.isInteractive) return;

    const elapsed = Date.now() - this.startTime;
    const dx = this.lastX - this.startX;
    const dy = this.lastY - this.startY;

    // Upward flick: hard drop.
    if (dy < -FLICK_DISTANCE && Math.abs(dy) > Math.abs(dx) && elapsed < FLICK_MAX_MS) {
      this.deps.game.hardDrop();
      return;
    }

    // Tap: rotate.
    if (!this.moved || (Math.abs(dx) < TAP_SLOP && Math.abs(dy) < TAP_SLOP)) {
      this.deps.game.rotate();
    }
  }
}
