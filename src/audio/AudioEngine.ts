import type { Xorshift32 } from '../core/rng';
import type { SoundName } from '../game/events';
import type { Settings } from '../settings/settings';

interface ToneOptions {
  type?: OscillatorType;
  frequency: number;
  duration?: number;
  volume?: number;
  slideTo?: number;
  startAt?: number;
}

/** Ambient drone parameters derived from live game state. */
export interface AmbientState {
  active: boolean;
  /** Bonus time shifts the drone lower and faster. */
  bonus: boolean;
  /** Detonations so far; the drone tightens as the run degrades. */
  intensity: number;
}

type AudioContextCtor = new () => AudioContext;

function resolveAudioContext(): AudioContextCtor | null {
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/** 8-bit style sound effect definitions, keyed by event name. */
const SFX: Readonly<Record<SoundName, readonly ToneOptions[]>> = {
  move: [{ frequency: 280, duration: 0.03, volume: 0.018, slideTo: 250 }],
  rotate: [{ type: 'triangle', frequency: 520, duration: 0.05, volume: 0.02, slideTo: 660 }],
  hold: [{ frequency: 220, duration: 0.07, slideTo: 320 }],
  softDrop: [{ frequency: 180, duration: 0.025, volume: 0.012, slideTo: 170 }],
  hardDrop: [{ type: 'sawtooth', frequency: 240, duration: 0.08, volume: 0.028, slideTo: 120 }],
  lock: [{ type: 'triangle', frequency: 150, duration: 0.05, slideTo: 110 }],
  explode: [{ type: 'sawtooth', frequency: 160, duration: 0.15, volume: 0.05, slideTo: 65 }],
  gameOver: [{ frequency: 280, duration: 0.1, slideTo: 200 }],
  clear: [
    { type: 'square', frequency: 620, duration: 0.06, volume: 0.025, slideTo: 780, startAt: 0 },
    { type: 'square', frequency: 780, duration: 0.07, volume: 0.022, slideTo: 960, startAt: 0.04 },
  ],
  // Rewind is emitted every frame while held, so it is deliberately sparse.
  rewind: [],
};

/**
 * Web Audio synth: no samples, every sound is generated from oscillators.
 *
 * Browsers refuse to start audio before a user gesture, so {@link unlock} must
 * be called from an input handler; until then every call is a no-op.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private bgmOsc: OscillatorNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmLfo: OscillatorNode | null = null;
  private ambient: AmbientState = { active: false, bonus: false, intensity: 0 };

  constructor(
    private readonly getSettings: () => Settings,
    private readonly rng: Xorshift32,
  ) {}

  /** Create/resume the context. Safe to call on every input event. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = resolveAudioContext();
      if (!Ctor) return;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.unlocked = true;
    this.updateAmbient(this.ambient);
  }

  play(sound: SoundName): void {
    if (sound === 'rewind') {
      // Stochastic chirping instead of a continuous tone.
      if (this.rng.next() < 0.25) {
        this.tone({
          type: 'sawtooth',
          frequency: 600 + this.rng.next() * 400,
          duration: 0.04,
          volume: 0.012,
          slideTo: 300,
        });
      }
      return;
    }
    for (const tone of SFX[sound]) this.tone(tone);
  }

  private tone(options: ToneOptions): void {
    const ctx = this.ctx;
    const settings = this.getSettings();
    if (!this.unlocked || !ctx || settings.seVolume <= 0) return;

    const {
      type = 'square',
      frequency,
      duration = 0.06,
      volume = 0.03,
      slideTo = null,
      startAt = 0,
    } = options;

    const now = ctx.currentTime + startAt;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    if (slideTo !== null) osc.frequency.linearRampToValueAtTime(slideTo, now + duration);

    // Exponential ramps cannot touch zero, hence the tiny epsilon floor.
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, volume * settings.seVolume),
      now + Math.min(0.01, duration / 3),
    );
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Drive the background drone from current game state. */
  updateAmbient(state: AmbientState): void {
    this.ambient = state;
    const ctx = this.ctx;
    if (!ctx || !this.unlocked) return;

    const settings = this.getSettings();
    if (!settings.bgmEnabled || !state.active) {
      this.bgmGain?.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.1);
      return;
    }

    if (!this.bgmOsc) this.buildDrone(ctx);
    if (!this.bgmGain || !this.bgmOsc || !this.bgmLfo) return;

    this.bgmGain.gain.setTargetAtTime(
      Math.max(0.0001, settings.bgmVolume * 0.06),
      ctx.currentTime,
      0.5,
    );
    this.bgmOsc.frequency.setTargetAtTime(
      (state.bonus ? 80 : 110) + state.intensity * 3,
      ctx.currentTime,
      1,
    );
    this.bgmLfo.frequency.setTargetAtTime(
      state.bonus ? 4 : 0.5 + state.intensity * 0.1,
      ctx.currentTime,
      1,
    );
  }

  private buildDrone(ctx: AudioContext): void {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 400;

    // Slow vibrato keeps the drone from sounding static.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.5;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 5;

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    lfo.start();

    this.bgmOsc = osc;
    this.bgmGain = gain;
    this.bgmLfo = lfo;
  }
}
