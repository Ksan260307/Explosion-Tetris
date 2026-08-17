import type { Game } from '../game/Game';
import type { Settings } from '../settings/settings';
import type { SettingsPanel } from '../ui/SettingsPanel';

export interface KeyboardInputDeps {
  game: Game;
  getSettings: () => Settings;
  settingsPanel: SettingsPanel;
  /** Called on any key, to satisfy the browser's audio autoplay gate. */
  onUserGesture: () => void;
}

/** Keyboard bindings for the whole game, driven by user-configurable codes. */
export class KeyboardInput {
  constructor(private readonly deps: KeyboardInputDeps) {}

  attach(target: Window | Document = document): () => void {
    const onKeyDown = (event: Event) => {
      this.handleKeyDown(event as KeyboardEvent);
    };
    const onKeyUp = (event: Event) => {
      this.handleKeyUp(event as KeyboardEvent);
    };
    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    return () => {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
    };
  }

  private handleKeyDown(event: KeyboardEvent): void {
    const { game, settingsPanel, onUserGesture } = this.deps;
    onUserGesture();

    // Rebinding swallows the keypress.
    if (settingsPanel.tryCaptureKey(event)) return;

    const keys = this.deps.getSettings().keybinds;

    if (event.code === keys.rewind) {
      if (game.isPlaying || game.isGameOver) {
        game.setRewinding(true);
        event.preventDefault();
      }
      return;
    }

    if (event.code === keys.pause) {
      game.togglePause();
      event.preventDefault();
      return;
    }

    if (event.code === keys.settings) {
      settingsPanel.open();
      event.preventDefault();
      return;
    }

    if (game.isPaused || game.isRewinding) return;

    switch (event.code) {
      case keys.left:
        game.moveHorizontal(-1);
        break;
      case keys.right:
        game.moveHorizontal(1);
        break;
      case keys.down:
        game.setSoftDropping(true);
        break;
      case keys.rotate:
        game.rotate();
        break;
      case keys.drop:
        game.hardDrop();
        break;
      case keys.hold:
        game.hold();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  private handleKeyUp(event: KeyboardEvent): void {
    const keys = this.deps.getSettings().keybinds;
    if (event.code === keys.down) this.deps.game.setSoftDropping(false);
    if (event.code === keys.rewind) this.deps.game.setRewinding(false);
  }
}
