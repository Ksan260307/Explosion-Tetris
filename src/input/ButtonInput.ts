import type { Game } from '../game/Game';
import { canvasEl, el } from '../ui/dom';

export interface ButtonInputDeps {
  game: Game;
  onStart: () => void;
  onUserGesture: () => void;
}

/** On-screen controls: the mobile pad plus the start/pause/resume buttons. */
export class ButtonInput {
  constructor(private readonly deps: ButtonInputDeps) {}

  attach(): void {
    const { game, onStart, onUserGesture } = this.deps;

    const press = (id: string, action: () => void): void => {
      el(id).addEventListener('pointerdown', (event) => {
        event.preventDefault();
        onUserGesture();
        action();
      });
    };

    const release = (id: string, action: () => void): void => {
      const node = el(id);
      for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
        node.addEventListener(type, (event) => {
          event.preventDefault();
          action();
        });
      }
    };

    press('btnLeft', () => {
      game.moveHorizontal(-1);
    });
    press('btnRight', () => {
      game.moveHorizontal(1);
    });
    press('btnRotate', () => {
      game.rotate();
    });
    press('btnDrop', () => {
      game.hardDrop();
    });
    press('btnHold', () => {
      game.hold();
    });

    press('btnDown', () => {
      game.setSoftDropping(true);
    });
    release('btnDown', () => {
      game.setSoftDropping(false);
    });

    press('btnRewind', () => {
      game.setRewinding(true);
    });
    release('btnRewind', () => {
      game.setRewinding(false);
    });

    canvasEl('holdCanvas').addEventListener('click', () => {
      onUserGesture();
      game.hold();
    });

    el('btnPause').addEventListener('click', () => {
      onUserGesture();
      game.togglePause();
    });
    el('btnResume').addEventListener('click', () => {
      onUserGesture();
      game.setPaused(false);
    });

    el('btnStart').addEventListener('click', () => {
      onUserGesture();
      onStart();
    });
    el('btnRestart').addEventListener('click', () => {
      onUserGesture();
      onStart();
    });
  }
}
