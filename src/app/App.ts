import { AudioEngine, type AmbientState } from '../audio/AudioEngine';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../core/constants';
import { Xorshift32 } from '../core/rng';
import { Phase } from '../core/types';
import { EffectsLayer } from '../effects/EffectsLayer';
import { Game } from '../game/Game';
import type { GameEvent } from '../game/events';
import { ButtonInput } from '../input/ButtonInput';
import { KeyboardInput } from '../input/KeyboardInput';
import { TouchInput } from '../input/TouchInput';
import { Renderer } from '../render/Renderer';
import {
  loadPersistedState,
  savePersistedState,
  type Settings,
  type SettingsStore,
} from '../settings/settings';
import { Hud } from '../ui/Hud';
import { Overlays } from '../ui/Overlays';
import { SettingsPanel } from '../ui/SettingsPanel';
import { canvasEl } from '../ui/dom';

/** Longest frame the simulation will integrate, to survive tab suspension. */
const MAX_FRAME_MS = 100;

export interface AppDeps {
  store?: SettingsStore;
}

/**
 * Composition root.
 *
 * Owns the animation loop and routes every {@link GameEvent} to the audio,
 * effects and UI layers. This is the only place where the simulation, the DOM
 * and the browser APIs meet.
 */
export class App {
  private readonly store: SettingsStore;
  private readonly settings: Settings;

  private readonly rng = new Xorshift32();
  private readonly game: Game;
  private readonly effects = new EffectsLayer(this.rng);
  private readonly audio: AudioEngine;
  private readonly renderer: Renderer;
  private readonly hud: Hud;
  private readonly overlays = new Overlays();
  private readonly settingsPanel: SettingsPanel;

  private lastTime = 0;
  private hudDirty = true;
  private ambientSignature = '';
  private frameHandle = 0;

  constructor(deps: AppDeps = {}) {
    this.store = deps.store ?? localStorage;

    const persisted = loadPersistedState(this.store);
    this.settings = persisted.settings;

    const getSettings = (): Settings => this.settings;

    this.game = new Game({
      getSettings,
      rng: this.rng,
      initialHighScore: persisted.highScore,
    });

    this.audio = new AudioEngine(getSettings, this.rng);
    this.hud = new Hud(this.game);

    const canvas = canvasEl('gameCanvas');
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;

    this.renderer = new Renderer({
      canvas,
      game: this.game,
      effects: this.effects,
      getSettings,
      rng: this.rng,
    });

    this.settingsPanel = new SettingsPanel({
      settings: this.settings,
      onChange: () => {
        this.persist();
        this.syncAmbient(true);
      },
      onOpen: () => {
        if (this.game.isPlaying && !this.game.isGameOver) this.game.setPaused(true);
      },
      onClose: () => {
        // Reveal the pause screen the modal was covering.
        if (this.game.isPaused) this.overlays.setPaused(true);
      },
    });

    this.game.events.on((event) => {
      this.handleEvent(event);
    });

    this.attachInput(canvas);
    this.seedRngFromUserInput();
  }

  /** Wire up input, paint the initial frame and start the loop. */
  boot(): void {
    this.hud.setHighScore(this.game.highScore);
    this.hud.refresh();
    this.renderer.draw();
    this.lastTime = performance.now();
    this.frameHandle = requestAnimationFrame((timestamp) => {
      this.loop(timestamp);
    });
  }

  stop(): void {
    cancelAnimationFrame(this.frameHandle);
  }

  private attachInput(canvas: HTMLCanvasElement): void {
    const onUserGesture = (): void => {
      this.audio.unlock();
      this.syncAmbient();
    };

    new KeyboardInput({
      game: this.game,
      getSettings: () => this.settings,
      settingsPanel: this.settingsPanel,
      onUserGesture,
    }).attach();

    new TouchInput({
      game: this.game,
      getSettings: () => this.settings,
      onUserGesture,
    }).attach(canvas);

    new ButtonInput({
      game: this.game,
      onUserGesture,
      onStart: () => {
        this.game.start();
      },
    }).attach();
  }

  /**
   * Fold input noise into the PRNG, so bomb placement is unpredictable even
   * though the simulation itself stays deterministic given a seed.
   */
  private seedRngFromUserInput(): void {
    document.addEventListener('pointermove', (event) => {
      this.rng.injectNoise(event.clientX + event.clientY);
    });
    document.addEventListener('keydown', (event) => {
      this.rng.injectNoise(event.code.length + event.key.charCodeAt(0));
    });
  }

  private loop(timestamp: number): void {
    const deltaTime = Math.min(MAX_FRAME_MS, timestamp - this.lastTime);
    this.lastTime = timestamp;

    this.game.tick(deltaTime);

    const simulating =
      this.game.isPlaying && !this.game.isGameOver && !this.game.isPaused && !this.game.isRewinding;
    if (simulating) this.effects.update(deltaTime);
    if (!this.game.isPaused) this.overlays.update(deltaTime);

    if (this.hudDirty || this.game.bonusTimeActive) {
      this.hud.refresh();
      this.hudDirty = false;
    }

    this.syncAmbient();
    this.renderer.draw();

    this.frameHandle = requestAnimationFrame((next) => {
      this.loop(next);
    });
  }

  private handleEvent(event: GameEvent): void {
    this.effects.handle(event);

    switch (event.type) {
      case 'sfx':
        this.audio.play(event.sound);
        break;
      case 'banner':
        this.overlays.showBanner(event.text, event.variant, event.durationMs);
        break;
      case 'allClearBonus':
        this.overlays.showAllClearBonus(event.amount);
        break;
      case 'started':
        this.overlays.hideAll();
        this.hudDirty = true;
        break;
      case 'gameOver':
        this.overlays.showGameOver(event.reason, event.score);
        this.persist();
        this.hudDirty = true;
        break;
      case 'pauseChanged':
        this.overlays.setPaused(event.paused);
        break;
      case 'rewindChanged':
        // Rewinding past the collapse revives the run, so drop the overlay.
        if (event.rewinding) this.overlays.hideGameOver();
        break;
      case 'highScore':
        this.hud.setHighScore(event.value);
        this.persist();
        break;
      case 'hudDirty':
        this.hudDirty = true;
        break;
      default:
        break;
    }
  }

  /** Push drone parameters to the audio engine only when they actually change. */
  private syncAmbient(force = false): void {
    const game = this.game;
    const state: AmbientState = {
      active:
        (game.isPlaying || game.phase === Phase.Ready || game.phase === Phase.GameOver) &&
        !game.isPaused &&
        !game.isRewinding,
      bonus: game.bonusTimeActive,
      intensity: game.explosions,
    };
    const signature = `${state.active}|${state.bonus}|${state.intensity}|${this.settings.bgmEnabled}|${this.settings.bgmVolume}`;
    if (!force && signature === this.ambientSignature) return;
    this.ambientSignature = signature;
    this.audio.updateAmbient(state);
  }

  private persist(): void {
    savePersistedState(this.store, {
      settings: this.settings,
      highScore: this.game.highScore,
    });
  }
}
