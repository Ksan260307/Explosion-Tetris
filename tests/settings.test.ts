import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  formatKeyName,
  loadPersistedState,
  normalizeSettings,
  savePersistedState,
  type SettingsStore,
} from '../src/settings/settings';

function fakeStore(initial: Record<string, string> = {}): SettingsStore & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe('normalizeSettings', () => {
  it('returns defaults for junk input', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('nonsense')).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(42)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid overrides', () => {
    const settings = normalizeSettings({ seVolume: 0.2, difficulty: 'hard', lockDelay: 200 });
    expect(settings.seVolume).toBe(0.2);
    expect(settings.difficulty).toBe('hard');
    expect(settings.lockDelay).toBe(200);
  });

  it('clamps out-of-range numbers', () => {
    const settings = normalizeSettings({
      seVolume: 5,
      bgmVolume: -3,
      lockDelay: 99999,
      swipeSensitivity: 1,
    });
    expect(settings.seVolume).toBe(1);
    expect(settings.bgmVolume).toBe(0);
    expect(settings.lockDelay).toBe(1000);
    expect(settings.swipeSensitivity).toBe(10);
  });

  it('rejects wrong types and unknown difficulties', () => {
    const settings = normalizeSettings({
      seVolume: 'loud',
      bgmEnabled: 'yes',
      difficulty: 'impossible',
    });
    expect(settings.seVolume).toBe(DEFAULT_SETTINGS.seVolume);
    expect(settings.bgmEnabled).toBe(DEFAULT_SETTINGS.bgmEnabled);
    expect(settings.difficulty).toBe('normal');
  });

  it('merges partial keybinds over the defaults', () => {
    const settings = normalizeSettings({ keybinds: { left: 'KeyA', bogus: 'KeyQ' } });
    expect(settings.keybinds.left).toBe('KeyA');
    expect(settings.keybinds.right).toBe(DEFAULT_SETTINGS.keybinds.right);
    expect(Object.keys(settings.keybinds)).toEqual(Object.keys(DEFAULT_SETTINGS.keybinds));
  });

  it('does not alias the default keybinds object', () => {
    const settings = normalizeSettings({});
    settings.keybinds.left = 'KeyZ';
    expect(DEFAULT_SETTINGS.keybinds.left).toBe('ArrowLeft');
  });
});

describe('persistence', () => {
  it('round-trips settings and high score', () => {
    const store = fakeStore();
    const settings = normalizeSettings({ difficulty: 'chaos', seVolume: 0.1 });
    savePersistedState(store, { settings, highScore: 4321 });

    const loaded = loadPersistedState(store);
    expect(loaded.settings).toEqual(settings);
    expect(loaded.highScore).toBe(4321);
  });

  it('survives corrupt stored JSON', () => {
    const store = fakeStore({ [STORAGE_KEYS.settings]: '{not json' });
    const loaded = loadPersistedState(store);
    expect(loaded.settings).toEqual(DEFAULT_SETTINGS);
    expect(loaded.highScore).toBe(0);
  });

  it('ignores a non-numeric stored high score', () => {
    const store = fakeStore({ [STORAGE_KEYS.highScore]: 'lots' });
    expect(loadPersistedState(store).highScore).toBe(0);
  });

  it('does not throw when storage rejects writes', () => {
    const store: SettingsStore = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => {
      savePersistedState(store, { settings: DEFAULT_SETTINGS, highScore: 1 });
    }).not.toThrow();
  });
});

describe('formatKeyName', () => {
  it('shortens common key codes', () => {
    expect(formatKeyName('ArrowLeft')).toBe('LEFT');
    expect(formatKeyName('KeyZ')).toBe('Z');
    expect(formatKeyName('Space')).toBe('SPACE');
    expect(formatKeyName('ShiftLeft')).toBe('SHIFT');
    expect(formatKeyName('Digit1')).toBe('1');
    expect(formatKeyName('ControlRight')).toBe('CTRL');
  });

  it('falls back to the raw code', () => {
    expect(formatKeyName('F13')).toBe('F13');
  });
});
