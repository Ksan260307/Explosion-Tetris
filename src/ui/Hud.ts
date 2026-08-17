import { RULES } from '../core/rules';
import type { Game } from '../game/Game';
import { PreviewRenderer } from '../render/PreviewRenderer';
import { canvasEl, el } from './dom';

const HOLD_READY_CLASS = 'mt-1 text-[9px] text-cyan-400 small-arcade transition-colors';
const HOLD_LOCKED_CLASS = 'mt-1 text-[9px] text-gray-600 small-arcade transition-colors';

/** The status header: score, level, dynamics bars and piece previews. */
export class Hud {
  private readonly score = el('scoreDisplay');
  private readonly level = el('levelDisplay');
  private readonly highScore = el('highScoreDisplay');
  private readonly finalHighScore = el('finalHighScore');
  private readonly danger = el('dangerDisplay');
  private readonly dangerStage = el('dangerStageDisplay');
  private readonly dangerBar = el('dangerBar');
  private readonly fever = el('feverDisplay');
  private readonly feverCombo = el('feverComboDisplay');
  private readonly feverBar = el('feverBar');
  private readonly holdStatus = el('holdStatus');
  private readonly holdPreview = new PreviewRenderer(canvasEl('holdCanvas'));
  private readonly nextPreview = new PreviewRenderer(canvasEl('nextCanvas'));

  /** Last drawn preview state, so the mini canvases only repaint on change. */
  private previewSignature = '';

  constructor(private readonly game: Game) {}

  refresh(): void {
    const game = this.game;

    this.score.textContent = String(game.score);
    this.level.textContent = String(game.level);
    this.setHighScore(game.highScore);

    const dangerInStage = game.dangerCount % RULES.dangerPerStage;
    this.danger.textContent = `${dangerInStage} / ${RULES.dangerPerStage}`;
    this.dangerStage.textContent = `PHASE ${game.dangerStage}`;
    this.dangerBar.style.width = `${Math.round((dangerInStage / RULES.dangerPerStage) * 100)}%`;

    if (game.feverActive) {
      this.fever.textContent = `${(game.feverTimer / 1000).toFixed(1)}s`;
      this.feverCombo.textContent = 'ACTIVE / DILATION';
      this.feverBar.style.width = `${Math.round((game.feverTimer / RULES.feverDurationMs) * 100)}%`;
    } else {
      this.fever.textContent = 'READY';
      this.feverCombo.textContent = `CHAIN ${game.justDisarmChain}/${RULES.feverChainRequired}`;
      this.feverBar.style.width = `${Math.round((game.justDisarmChain / RULES.feverChainRequired) * 100)}%`;
    }

    this.holdStatus.textContent = game.canHold ? 'READY' : 'LOCKED';
    this.holdStatus.className = game.canHold ? HOLD_READY_CLASS : HOLD_LOCKED_CLASS;

    const signature = `${game.holdPieceKey}|${game.canHold}|${game.nextPieceKey}|${game.nextPieceBomb}`;
    if (signature !== this.previewSignature) {
      this.previewSignature = signature;
      this.holdPreview.draw(game.holdPieceKey, { enabled: game.canHold });
      this.nextPreview.draw(game.nextPieceKey, { armed: game.nextPieceBomb });
    }
  }

  setHighScore(value: number): void {
    const text = String(value);
    this.highScore.textContent = text;
    this.finalHighScore.textContent = text;
  }
}
