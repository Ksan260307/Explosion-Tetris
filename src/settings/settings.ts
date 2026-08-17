import type { Difficulty, InputAction } from '../core/types';

export type Keybinds = Record<InputAction, string>;

export interface Settings {
  seVolume: number;
  bgmVolume: number;
  bgmEnabled: boolean;
  difficulty: Difficulty;
  /** Grace period in ms between touching down and locking. */
  lockDelay: number;
  /** Swipe distance in px that moves the piece one column. */
  swipeSensitivity: number;
  showDangerZone: boolean;
  keybinds: Keybinds;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  seVolume: 0.75,
  bgmVolume: 0.4,
  bgmEnabled: true,
  difficulty: 'normal',
  lockDelay: 450,
  swipeSensitivity: 24,
  showDangerZone: true,
  keybinds: {
    left: 'ArrowLeft',
    right: 'ArrowRight',
    down: 'ArrowDown',
    rotate: 'ArrowUp',
    drop: 'Space',
    hold: 'ShiftLeft',
    pause: 'KeyP',
    settings: 'KeyO',
    rewind: 'KeyZ',
  },
};

export const STORAGE_KEYS = {
  highScore: 'explosionTetris.highScore',
  settings: 'explosionTetris.settings',
} as const;

/** Keys used before the terminology cleanup; read once so saves carry over. */
const LEGACY_STORAGE_KEYS = {
  highScore: 'ucdf_highscore',
  settings: 'ucdf_settings',
} as const;

const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard', 'chaos'];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Merge an untrusted parsed object over the defaults.
 *
 * Persisted settings come from `localStorage`, which the user (or an older
 * build) can have written anything into, so every field is validated rather
 * than spread blindly.
 */
export function normalizeSettings(raw: unknown): Settings {
  const source: Record<string, unknown> =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};

  const rawKeybinds =
    typeof source.keybinds === 'object' && source.keybinds !== null
      ? (source.keybinds as Record<string, unknown>)
      : {};

  const keybinds = { ...DEFAULT_SETTINGS.keybinds };
  for (const action of Object.keys(keybinds) as InputAction[]) {
    const bound = rawKeybinds[action];
    if (typeof bound === 'string' && bound.length > 0) keybinds[action] = bound;
  }

  const difficulty = DIFFICULTIES.includes(source.difficulty as Difficulty)
    ? (source.difficulty as Difficulty)
    : DEFAULT_SETTINGS.difficulty;

  return {
    seVolume: num(source.seVolume, DEFAULT_SETTINGS.seVolume, 0, 1),
    bgmVolume: num(source.bgmVolume, DEFAULT_SETTINGS.bgmVolume, 0, 1),
    bgmEnabled: bool(source.bgmEnabled, DEFAULT_SETTINGS.bgmEnabled),
    difficulty,
    lockDelay: num(source.lockDelay, DEFAULT_SETTINGS.lockDelay, 100, 1000),
    swipeSensitivity: num(source.swipeSensitivity, DEFAULT_SETTINGS.swipeSensitivity, 10, 100),
    showDangerZone: bool(source.showDangerZone, DEFAULT_SETTINGS.showDangerZone),
    keybinds,
  };
}

/** Minimal slice of the Storage API, so tests can pass a fake. */
export interface SettingsStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PersistedState {
  settings: Settings;
  highScore: number;
}

export function loadPersistedState(store: SettingsStore): PersistedState {
  let settings = normalizeSettings(null);
  try {
    const saved =
      store.getItem(STORAGE_KEYS.settings) ?? store.getItem(LEGACY_STORAGE_KEYS.settings);
    if (saved !== null) settings = normalizeSettings(JSON.parse(saved));
  } catch {
    // Corrupt payload: fall back to defaults rather than blocking startup.
  }

  const rawScore =
    store.getItem(STORAGE_KEYS.highScore) ?? store.getItem(LEGACY_STORAGE_KEYS.highScore) ?? '';
  const savedScore = Number.parseInt(rawScore, 10);
  const highScore = Number.isFinite(savedScore) && savedScore > 0 ? savedScore : 0;

  return { settings, highScore };
}

export function savePersistedState(store: SettingsStore, state: PersistedState): void {
  try {
    store.setItem(STORAGE_KEYS.settings, JSON.stringify(state.settings));
    store.setItem(STORAGE_KEYS.highScore, String(state.highScore));
  } catch {
    // Private browsing or a full quota: persistence is best-effort.
  }
}

/** Human-readable label for a `KeyboardEvent.code`. */
export function formatKeyName(code: string): string {
  if (code.startsWith('Arrow')) return code.replace('Arrow', '').toUpperCase();
  if (code.startsWith('Key')) return code.replace('Key', '');
  if (code.startsWith('Digit')) return code.replace('Digit', '');
  if (code === 'Space') return 'SPACE';
  if (code.startsWith('Shift')) return 'SHIFT';
  if (code.startsWith('Control')) return 'CTRL';
  if (code.startsWith('Alt')) return 'ALT';
  return code.toUpperCase();
}
