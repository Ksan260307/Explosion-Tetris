import { getDifficultyPreset } from '../core/rules';
import type { Difficulty, InputAction } from '../core/types';
import { DEFAULT_SETTINGS, formatKeyName, type Settings } from '../settings/settings';
import { el, inputEl, selectEl } from './dom';

const KEYBIND_HINT_IDLE = '変更したいボタンをクリックしてキー入力';

export interface SettingsPanelDeps {
  settings: Settings;
  /** Persist and propagate a settings change. */
  onChange: () => void;
  onOpen: () => void;
  onClose: () => void;
}

/**
 * The UCD-F PARAMS modal.
 *
 * Mutates the live settings object in place and notifies the app, so changes
 * to volume, difficulty or lock delay take effect on the next frame.
 */
export class SettingsPanel {
  private readonly modal = el('settingsModal');
  private readonly keybindHint = el('keybindHint');
  private capturingAction: InputAction | null = null;

  constructor(private readonly deps: SettingsPanelDeps) {
    this.bindControls();
    this.bindKeybindButtons();
    this.sync();
  }

  get isCapturingKey(): boolean {
    return this.capturingAction !== null;
  }

  open(): void {
    this.deps.onOpen();
    this.modal.classList.remove('hidden');
    this.modal.style.display = 'flex';
    this.sync();
  }

  close(): void {
    this.modal.classList.add('hidden');
    this.modal.style.display = '';
    this.capturingAction = null;
    this.keybindHint.textContent = KEYBIND_HINT_IDLE;
    this.sync();
    this.deps.onClose();
  }

  /**
   * Consume a keypress as a rebind while capture is armed.
   * Returns true when the event was used and should not reach the game.
   */
  tryCaptureKey(event: KeyboardEvent): boolean {
    if (!this.capturingAction) return false;
    event.preventDefault();
    this.deps.settings.keybinds[this.capturingAction] = event.code;
    this.capturingAction = null;
    this.keybindHint.textContent = KEYBIND_HINT_IDLE;
    this.deps.onChange();
    this.sync();
    return true;
  }

  private beginCapture(action: InputAction): void {
    this.capturingAction = action;
    this.keybindHint.innerHTML = `<span class="text-cyan-300">【${action.toUpperCase()}】</span>のキーを押してください...`;
    this.sync();
  }

  private bindControls(): void {
    const { settings, onChange } = this.deps;

    el('btnSettings').addEventListener('click', () => {
      this.open();
    });
    el('btnCloseSettings').addEventListener('click', () => {
      this.close();
    });

    inputEl('settingSeVolume').addEventListener('input', (event) => {
      settings.seVolume = Number((event.target as HTMLInputElement).value) / 100;
      onChange();
      this.sync();
    });
    inputEl('settingBgmVolume').addEventListener('input', (event) => {
      settings.bgmVolume = Number((event.target as HTMLInputElement).value) / 100;
      onChange();
      this.sync();
    });
    inputEl('settingBgmEnabled').addEventListener('change', (event) => {
      settings.bgmEnabled = (event.target as HTMLInputElement).checked;
      onChange();
      this.sync();
    });
    selectEl('settingDifficulty').addEventListener('change', (event) => {
      settings.difficulty = (event.target as HTMLSelectElement).value as Difficulty;
      onChange();
      this.sync();
    });
    inputEl('settingLockDelay').addEventListener('input', (event) => {
      settings.lockDelay = Number((event.target as HTMLInputElement).value);
      onChange();
      this.sync();
    });
    inputEl('settingSwipeSensitivity').addEventListener('input', (event) => {
      settings.swipeSensitivity = Number((event.target as HTMLInputElement).value);
      onChange();
      this.sync();
    });
    inputEl('settingShowDangerZone').addEventListener('change', (event) => {
      settings.showDangerZone = (event.target as HTMLInputElement).checked;
      onChange();
      this.sync();
    });
  }

  private bindKeybindButtons(): void {
    for (const button of document.querySelectorAll<HTMLElement>('.keybind-btn')) {
      const action = button.dataset.keybindAction as InputAction | undefined;
      if (!action) continue;
      button.addEventListener('click', () => {
        this.beginCapture(action);
      });
    }

    el('btnResetKeybinds').addEventListener('click', () => {
      this.deps.settings.keybinds = { ...DEFAULT_SETTINGS.keybinds };
      this.capturingAction = null;
      this.keybindHint.textContent = KEYBIND_HINT_IDLE;
      this.deps.onChange();
      this.sync();
    });
  }

  /** Push current settings values into every control. */
  sync(): void {
    const settings = this.deps.settings;

    inputEl('settingSeVolume').value = String(settings.seVolume * 100);
    el('settingSeVolumeValue').textContent = `${Math.floor(settings.seVolume * 100)}%`;
    inputEl('settingBgmVolume').value = String(settings.bgmVolume * 100);
    el('settingBgmVolumeValue').textContent = `${Math.floor(settings.bgmVolume * 100)}%`;
    inputEl('settingBgmEnabled').checked = settings.bgmEnabled;
    selectEl('settingDifficulty').value = settings.difficulty;
    el('settingDifficultyValue').textContent = getDifficultyPreset(settings.difficulty).label;
    inputEl('settingLockDelay').value = String(settings.lockDelay);
    el('settingLockDelayValue').textContent = `${settings.lockDelay}ms`;
    inputEl('settingSwipeSensitivity').value = String(settings.swipeSensitivity);
    el('settingSwipeSensitivityValue').textContent = `${settings.swipeSensitivity}px`;
    inputEl('settingShowDangerZone').checked = settings.showDangerZone;

    for (const button of document.querySelectorAll<HTMLElement>('.keybind-btn')) {
      const action = button.dataset.keybindAction as InputAction | undefined;
      if (!action) continue;
      const accent = action === 'rewind' ? 'text-purple-300' : 'text-yellow-300';
      const label = formatKeyName(settings.keybinds[action]);
      button.innerHTML = `${action.toUpperCase()}: <span class="${accent} float-right">${label}</span>`;
      button.classList.toggle('capturing-key', this.capturingAction === action);
    }
  }
}
