import { RULES } from '../core/rules';
import type { Game } from '../game/Game';
import { PreviewRenderer } from '../render/PreviewRenderer';
import { canvasEl, el } from './dom';

const HOLD_READY_CLASS = 'mt-1 text-[9px] text-cyan-400 small-arcade transition-colors';
const HOLD_LOCKED_CLASS = 'mt-1 text-[9px] text-gray-600 small-arcade transition-colors';

/** The status header: score, level, difficulty meters and piece previews. */
export class Hud {
  private readonly score = el('scoreDisplay');
  private readonly level = el('levelDisplay');
  private readonly highScore = el('highScoreDisplay');
  private readonly finalHighScore = el('finalHighScore');
  private readonly bombRate = el('bombRateDisplay');
  private readonly incomingGarbage = el('incomingGarbageDisplay');
  private readonly bombRateBar = el('bombRateBar');
  private readonly bonus = el('bonusDisplay');
  private readonly bonusChain = el('bonusChainDisplay');
  private readonly bonusBar = el('bonusBar');
  private readonly holdStatus = el('holdStatus');
  private readonly holdPreview = new PreviewRenderer(canvasEl('holdCanvas'));
  private readonly nextPreviews: PreviewRenderer[];

  /** Last drawn preview state, so the mini canvases only repaint on change. */
  private previewSignature = '';

  constructor(private readonly game: Game) {
    this.nextPreviews = Array.from(
      { length: RULES.nextQueueLength },
      (_, i) => new PreviewRenderer(canvasEl(`nextCanvas${i}`)),
    );
  }

  refresh(): void {
    const game = this.game;

    this.score.textContent = String(game.score);
    this.level.textContent = String(game.level);
    this.setHighScore(game.highScore);

    // The bomb rate is what actually decides the run, so it gets the meter.
    const bombPercent = Math.round(game.bombChance * 100);
    this.bombRate.textContent = `${bombPercent}%`;
    const incoming = game.pendingGarbageRows;
    this.incomingGarbage.textContent = incoming > 0 ? `GARBAGE +${incoming}` : 'NO GARBAGE';
    this.incomingGarbage.className =
      incoming > 0
        ? 'small-arcade text-[10px] text-orange-300'
        : 'small-arcade text-[10px] text-gray-500';
    this.bombRateBar.style.width = `${Math.round((game.bombChance / RULES.maxBombChance) * 100)}%`;

    if (game.bonusTimeActive) {
      this.bonus.textContent = `${(game.bonusTimer / 1000).toFixed(1)}s`;
      this.bonusChain.textContent = 'ACTIVE / SCORE x2';
      this.bonusBar.style.width = `${Math.round((game.bonusTimer / RULES.bonusDurationMs) * 100)}%`;
    } else {
      this.bonus.textContent = 'READY';
      this.bonusChain.textContent = `DEFUSE ${game.defuseChain}/${RULES.bonusChainRequired}`;
      this.bonusBar.style.width = `${Math.round((game.defuseChain / RULES.bonusChainRequired) * 100)}%`;
    }

    this.holdStatus.textContent = game.canHold ? 'READY' : 'USED';
    this.holdStatus.className = game.canHold ? HOLD_READY_CLASS : HOLD_LOCKED_CLASS;

    const signature = [
      game.heldPiece?.key,
      game.heldPiece?.fuseMs !== null && game.heldPiece !== null,
      game.canHold,
      ...game.nextQueue.map((piece) => `${piece.key}:${piece.fuseMs === null ? 'x' : 'b'}`),
    ].join('|');

    if (signature !== this.previewSignature) {
      this.previewSignature = signature;
      this.holdPreview.draw(game.heldPiece, { enabled: game.canHold });
      this.nextPreviews.forEach((preview, i) => {
        preview.draw(game.nextQueue[i] ?? null);
      });
    }
  }

  setHighScore(value: number): void {
    const text = String(value);
    this.highScore.textContent = text;
    this.finalHighScore.textContent = text;
  }
}
