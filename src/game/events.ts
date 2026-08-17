/**
 * The simulation never touches the DOM. Everything it wants the outside world
 * to show or play is published as one of these events, and the app layer wires
 * them to audio, particles, HUD and overlays.
 */

export type SoundName =
  | 'move'
  | 'rotate'
  | 'hold'
  | 'softDrop'
  | 'hardDrop'
  | 'lock'
  | 'explode'
  | 'gameOver'
  | 'clear'
  | 'rewind';

export type BannerVariant = 'combo' | 'bonus' | 'bonusEnd' | 'allClear' | 'explosion';

export type GameEvent =
  /* Audio */
  | { type: 'sfx'; sound: SoundName }

  /* Lifecycle */
  | { type: 'started' }
  | { type: 'gameOver'; reason: string; score: number }
  | { type: 'pauseChanged'; paused: boolean }
  | { type: 'rewindChanged'; rewinding: boolean }
  /** Score, level, hold, bomb rate or bonus time changed — the HUD should re-read state. */
  | { type: 'hudDirty' }
  | { type: 'highScore'; value: number }

  /* Presentation intents, in board coordinates */
  | { type: 'banner'; text: string; variant: BannerVariant; durationMs: number }
  | { type: 'allClearBonus'; amount: number }
  | { type: 'burst'; col: number; row: number; colorIdx: number; count: number }
  | { type: 'floatingText'; col: number; row: number; text: string; color: string }
  | { type: 'clearParticles' }
  | { type: 'shake'; ms: number }
  | { type: 'flash'; strength: number }
  | {
      type: 'hardDropTrail';
      col: number;
      startRow: number;
      endRow: number;
      width: number;
      colorIdx: number;
    };

export type GameEventListener = (event: GameEvent) => void;

/** Tiny synchronous fan-out. */
export class EventBus {
  private readonly listeners = new Set<GameEventListener>();

  on(listener: GameEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: GameEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
