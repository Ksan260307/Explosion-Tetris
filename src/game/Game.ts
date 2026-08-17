import { Board, packCell } from '../core/board';
import { COLS, ROWS } from '../core/constants';
import { PieceBag } from '../core/pieceBag';
import { Xorshift32 } from '../core/rng';
import {
  RULES,
  SCORE,
  garbageRowsForExplosion,
  getBombChance,
  getBombFuseMs,
  getDropInterval,
  levelForLines,
  lineClearScore,
} from '../core/rules';
import {
  ROTATION_KICKS,
  clonePiece,
  createPiece,
  rotateBombPos,
  rotateMatrix,
} from '../core/tetromino';
import { Phase, type Piece, type QueuedPiece } from '../core/types';
import type { Settings } from '../settings/settings';
import { EventBus, type GameEvent } from './events';
import { RingBuffer, type Snapshot } from './history';

/** ~5 seconds of history at 60fps. */
export const HISTORY_MAX_FRAMES = 300;

/** Line-clear flash duration before rows actually collapse. */
const CLEAR_ANIM_MS = 320;

/** States restored per frame while rewinding, so reversal runs at 2x. */
const REWIND_STATES_PER_FRAME = 2;

export interface GameDeps {
  /** Read live settings — changes in the settings panel apply immediately. */
  getSettings: () => Settings;
  rng?: Xorshift32;
  initialHighScore?: number;
}

/**
 * The simulation.
 *
 * Owns all mutable game state and advances it in fixed steps. It has no
 * knowledge of the DOM, canvas or audio: everything it wants shown is
 * published on {@link Game.events}.
 */
export class Game {
  readonly board = new Board();
  readonly rng: Xorshift32;
  readonly events = new EventBus();

  private readonly getSettings: () => Settings;
  private readonly history = new RingBuffer<Snapshot>(HISTORY_MAX_FRAMES);
  private readonly bag: PieceBag;

  /* --- Score & progression --- */
  score = 0;
  highScore = 0;
  level = 1;
  lines = 0;
  combo = 0;

  /* --- Difficulty drivers --- */
  /** Bombs that have detonated this run; the main difficulty ratchet. */
  explosions = 0;
  /** Lines cleared since the last explosion was forgiven. */
  private linesTowardForgiveness = 0;
  bonusTimer = 0;
  defuseChain = 0;
  pendingGarbage = 0;
  /** Shared gap column for the current garbage wave. */
  private garbageGapCol = 0;

  /* --- Flow control --- */
  phase: Phase = Phase.Ready;
  isPlaying = false;
  isGameOver = false;
  isPaused = false;
  isRewinding = false;
  /** Set once a rewind actually restores a frame, so the cost is only charged then. */
  private rewindUsed = false;

  /* --- Pieces --- */
  currentPiece: Piece | null = null;
  nextQueue: QueuedPiece[] = [];
  heldPiece: QueuedPiece | null = null;
  canHold = true;

  /* --- Timers (ms) --- */
  private dropTimer = 0;
  private lockTimer = 0;
  private clearAnimTimer = 0;
  private linesToClear: number[] = [];
  private pendingDefuses = 0;
  private pendingAllClear = false;
  isSoftDropping = false;

  constructor(deps: GameDeps) {
    this.getSettings = deps.getSettings;
    this.rng = deps.rng ?? new Xorshift32();
    this.bag = new PieceBag(this.rng);
    this.highScore = deps.initialHighScore ?? 0;
  }

  private emit(event: GameEvent): void {
    this.events.emit(event);
  }

  /* ------------------------------------------------------------------ *
   * Derived state
   * ------------------------------------------------------------------ */

  get bonusTimeActive(): boolean {
    return this.bonusTimer > 0;
  }

  get dropInterval(): number {
    return getDropInterval(
      this.level,
      this.explosions,
      this.getSettings().difficulty,
      this.bonusTimeActive,
    );
  }

  get bombChance(): number {
    return getBombChance(this.level, this.explosions, this.getSettings().difficulty);
  }

  /** Garbage rows currently queued up, rounded down to whole rows. */
  get pendingGarbageRows(): number {
    return Math.floor(this.pendingGarbage / RULES.garbagePerRow);
  }

  /** The piece that will spawn next, for the HUD preview. */
  get nextPiece(): QueuedPiece | null {
    return this.nextQueue[0] ?? null;
  }

  /** True while the player may act on the falling piece. */
  private get acceptsInput(): boolean {
    return (
      this.isPlaying &&
      !this.isGameOver &&
      !this.isPaused &&
      !this.isRewinding &&
      !!this.currentPiece
    );
  }

  /* ------------------------------------------------------------------ *
   * Lifecycle
   * ------------------------------------------------------------------ */

  start(): void {
    this.board.clear();
    this.score = 0;
    this.level = 1;
    this.lines = 0;
    this.combo = 0;
    this.explosions = 0;
    this.linesTowardForgiveness = 0;
    this.bonusTimer = 0;
    this.defuseChain = 0;
    this.pendingGarbage = 0;
    this.pendingDefuses = 0;
    this.pendingAllClear = false;

    this.isGameOver = false;
    this.isPlaying = true;
    this.isPaused = false;
    this.isRewinding = false;
    this.rewindUsed = false;
    this.isSoftDropping = false;
    this.phase = Phase.Playing;

    this.dropTimer = 0;
    this.lockTimer = 0;
    this.clearAnimTimer = 0;
    this.linesToClear = [];

    this.heldPiece = null;
    this.canHold = true;
    this.currentPiece = null;

    this.bag.reset();
    this.garbageGapCol = this.rng.int(COLS);
    this.nextQueue = [];
    for (let i = 0; i < RULES.nextQueueLength; i++) this.nextQueue.push(this.drawPiece());

    this.history.clear();

    this.emit({ type: 'clearParticles' });
    this.emit({ type: 'started' });
    this.spawnFromQueue();
    this.emit({ type: 'hudDirty' });
  }

  setPaused(paused: boolean): void {
    if (this.isGameOver || this.isRewinding || this.phase === Phase.Ready) return;
    if (this.isPaused === paused) return;
    this.isPaused = paused;
    this.emit({ type: 'pauseChanged', paused });
  }

  togglePause(): void {
    this.setPaused(!this.isPaused);
  }

  setRewinding(rewinding: boolean): void {
    if (rewinding && !this.isPlaying && !this.isGameOver) return;
    if (this.isRewinding === rewinding) return;
    this.isRewinding = rewinding;

    if (rewinding) {
      this.rewindUsed = false;
    } else if (this.rewindUsed) {
      // Charged on release so the restored score is what gets taxed.
      const forfeited = Math.floor(this.score * RULES.rewindScorePenalty);
      this.score = Math.max(0, this.score - forfeited);
      this.rewindUsed = false;
      if (forfeited > 0) {
        this.emit({
          type: 'banner',
          text: `REWIND COST -${forfeited}`,
          variant: 'explosion',
          durationMs: 1400,
        });
      }
      this.emit({ type: 'hudDirty' });
    }

    this.emit({ type: 'rewindChanged', rewinding });
  }

  private triggerGameOver(reason: string): void {
    if (this.isGameOver) return;
    this.isGameOver = true;
    this.isPlaying = false;
    this.isSoftDropping = false;
    this.phase = Phase.GameOver;
    this.emit({ type: 'sfx', sound: 'gameOver' });
    this.emit({ type: 'gameOver', reason, score: this.score });
  }

  /* ------------------------------------------------------------------ *
   * Frame advance
   * ------------------------------------------------------------------ */

  /**
   * Advance one frame. Returns without simulating while paused, and rewinds
   * instead of advancing while the rewind key is held.
   */
  tick(deltaTime: number): void {
    if (!this.isPlaying && !this.isGameOver) return;

    if (this.isRewinding) {
      this.rewindFrame();
      return;
    }
    if (this.isPaused) return;

    if (!this.isGameOver) this.saveSnapshot();
    this.update(deltaTime);
  }

  private update(deltaTime: number): void {
    if (this.isGameOver) return;

    this.board.advanceSettleOffsets(deltaTime);
    this.tickCarriedFuses(deltaTime);

    if (this.bonusTimer > 0) {
      this.bonusTimer -= deltaTime;
      if (this.bonusTimer <= 0) {
        this.bonusTimer = 0;
        this.emit({
          type: 'banner',
          text: 'BONUS TIME OVER',
          variant: 'bonusEnd',
          durationMs: 1200,
        });
        this.emit({ type: 'hudDirty' });
      }
    }

    if (this.clearAnimTimer > 0) {
      this.clearAnimTimer -= deltaTime;
      if (this.clearAnimTimer <= 0) this.processLineClearEnd();
      return;
    }

    // An explosion can end the run (garbage rise tops out), so the result is
    // checked rather than re-reading `isGameOver`, which the compiler has
    // already narrowed to false at this point.
    const stillRunning = this.updateBombs(deltaTime);
    if (!stillRunning || !this.currentPiece) return;

    this.applyGravity(deltaTime);
  }

  /**
   * Run the fuse on the falling piece and on anything stashed in hold.
   *
   * Holding a bomb used to erase it outright, which made the whole mechanic
   * optional. Now hold buys position but never time.
   */
  private tickCarriedFuses(deltaTime: number): void {
    const piece = this.currentPiece;
    if (piece !== null && piece.fuseMs !== null) {
      piece.fuseMs = Math.max(0, piece.fuseMs - deltaTime);
    }
    const held = this.heldPiece;
    if (held !== null && held.fuseMs !== null) {
      held.fuseMs = Math.max(0, held.fuseMs - deltaTime);
    }
  }

  private applyGravity(deltaTime: number): void {
    const piece = this.currentPiece;
    if (!piece) return;

    const softDropping = this.isSoftDropping && this.phase === Phase.Playing;
    this.dropTimer += softDropping ? deltaTime * RULES.softDropMultiplier : deltaTime;

    if (this.dropTimer >= this.dropInterval) {
      if (!this.board.collides(piece.x, piece.y + 1, piece.shape)) {
        piece.y++;
        if (softDropping) this.addScore(SCORE.perSoftDropCell);
        this.lockTimer = 0;
      }
      this.dropTimer = 0;
    }

    if (this.board.collides(piece.x, piece.y + 1, piece.shape)) {
      this.lockTimer += deltaTime;
      if (this.lockTimer >= this.getSettings().lockDelay) this.finalizeLock();
    } else {
      this.lockTimer = 0;
    }
  }

  /* ------------------------------------------------------------------ *
   * Rewind
   * ------------------------------------------------------------------ */

  private saveSnapshot(): void {
    this.history.push({
      board: this.board.snapshot(),
      score: this.score,
      level: this.level,
      lines: this.lines,
      combo: this.combo,
      explosions: this.explosions,
      linesTowardForgiveness: this.linesTowardForgiveness,
      bonusTimer: this.bonusTimer,
      defuseChain: this.defuseChain,
      pendingDefuses: this.pendingDefuses,
      pendingGarbage: this.pendingGarbage,
      garbageGapCol: this.garbageGapCol,
      isGameOver: this.isGameOver,
      isPlaying: this.isPlaying,
      isPaused: this.isPaused,
      phase: this.phase,
      dropTimer: this.dropTimer,
      lockTimer: this.lockTimer,
      clearAnimTimer: this.clearAnimTimer,
      linesToClear: [...this.linesToClear],
      nextQueue: this.nextQueue.map((entry) => ({ ...entry })),
      bag: this.bag.snapshot(),
      heldPiece: this.heldPiece ? { ...this.heldPiece } : null,
      canHold: this.canHold,
      currentPiece: this.currentPiece ? clonePiece(this.currentPiece) : null,
    });
  }

  private restoreSnapshot(): boolean {
    const snapshot = this.history.pop();
    if (!snapshot) return false;

    const wasGameOver = this.isGameOver;

    this.board.copyFrom(snapshot.board);
    this.score = snapshot.score;
    this.level = snapshot.level;
    this.lines = snapshot.lines;
    this.combo = snapshot.combo;
    this.explosions = snapshot.explosions;
    this.linesTowardForgiveness = snapshot.linesTowardForgiveness;
    this.bonusTimer = snapshot.bonusTimer;
    this.defuseChain = snapshot.defuseChain;
    this.pendingDefuses = snapshot.pendingDefuses;
    this.pendingGarbage = snapshot.pendingGarbage;
    this.garbageGapCol = snapshot.garbageGapCol;
    this.isGameOver = snapshot.isGameOver;
    this.isPlaying = snapshot.isPlaying;
    this.isPaused = snapshot.isPaused;
    this.phase = snapshot.phase;
    this.dropTimer = snapshot.dropTimer;
    this.lockTimer = snapshot.lockTimer;
    this.clearAnimTimer = snapshot.clearAnimTimer;
    this.linesToClear = [...snapshot.linesToClear];
    this.nextQueue = snapshot.nextQueue.map((entry) => ({ ...entry }));
    this.bag.restore(snapshot.bag);
    this.heldPiece = snapshot.heldPiece ? { ...snapshot.heldPiece } : null;
    this.canHold = snapshot.canHold;
    this.currentPiece = snapshot.currentPiece ? clonePiece(snapshot.currentPiece) : null;

    // Rewinding past the moment of collapse revives the run.
    if (wasGameOver && !this.isGameOver) this.isPlaying = true;

    this.emit({ type: 'clearParticles' });
    this.emit({ type: 'hudDirty' });
    return true;
  }

  private rewindFrame(): void {
    let restoredAny = false;
    for (let i = 0; i < REWIND_STATES_PER_FRAME; i++) {
      if (this.restoreSnapshot()) restoredAny = true;
    }
    if (restoredAny) {
      this.rewindUsed = true;
      this.emit({ type: 'sfx', sound: 'rewind' });
    } else {
      this.setRewinding(false);
    }
  }

  /* ------------------------------------------------------------------ *
   * Piece flow
   * ------------------------------------------------------------------ */

  /** Draw one piece from the bag, deciding there and then whether it is armed. */
  private drawPiece(): QueuedPiece {
    const key = this.bag.next();
    const armed = this.rng.next() < this.bombChance;
    return {
      key,
      fuseMs: armed
        ? getBombFuseMs(this.level, this.explosions, this.getSettings().difficulty)
        : null,
    };
  }

  private spawnFromQueue(): void {
    const queued = this.nextQueue.shift();
    this.nextQueue.push(this.drawPiece());
    if (!queued) return;
    this.spawn(queued);
  }

  private spawn(queued: QueuedPiece): void {
    const piece = createPiece(queued.key, this.rng, queued.fuseMs);
    this.currentPiece = piece;

    if (this.board.collides(piece.x, piece.y, piece.shape)) {
      this.triggerGameOver('Blocked at spawn');
      return;
    }

    this.phase = Phase.Playing;
    this.emit({ type: 'hudDirty' });
  }

  private finalizeLock(): void {
    const piece = this.currentPiece;
    if (!piece) return;

    this.emit({ type: 'sfx', sound: 'lock' });

    for (let r = 0; r < piece.shape.length; r++) {
      const row = piece.shape[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue;
        const boardY = piece.y + r;
        const boardX = piece.x + c;
        if (boardY < 0) {
          this.triggerGameOver('Stacked past the top');
          return;
        }
        const isBombCell = piece.bombPos?.r === r && piece.bombPos.c === c;
        this.board.set(
          boardY,
          boardX,
          packCell(piece.colorIdx, isBombCell, isBombCell ? (piece.fuseMs ?? 0) : 0, false, 0),
        );
      }
    }

    this.currentPiece = null;
    this.lockTimer = 0;
    this.dropTimer = 0;
    this.canHold = true;
    this.emit({ type: 'hudDirty' });

    if (!this.beginLineClear()) {
      this.combo = 0;
      this.startGarbagePhaseOrSpawn();
    }
  }

  /* ------------------------------------------------------------------ *
   * Line clearing
   * ------------------------------------------------------------------ */

  /** Detect full rows and start the flash animation. Returns true if any. */
  private beginLineClear(): boolean {
    this.linesToClear = this.board.findFullRows();
    this.pendingDefuses = 0;
    this.pendingAllClear = false;
    if (this.linesToClear.length === 0) return false;

    for (const row of this.linesToClear) {
      for (let c = 0; c < COLS; c++) {
        const cell = this.board.cellAt(Board.indexOf(row, c));
        if (!cell) continue;
        if (cell.isBomb && cell.timeLeft <= RULES.defuseWindowMs) {
          this.pendingDefuses++;
          if (cell.timeLeft <= RULES.allClearWindowMs) this.pendingAllClear = true;
        }
        this.emit({ type: 'burst', col: c, row, colorIdx: cell.colorIdx, count: 2 });
      }
      this.board.markRowClearing(row);
    }

    this.clearAnimTimer = CLEAR_ANIM_MS;
    this.phase = Phase.Clearing;
    this.emit({ type: 'sfx', sound: 'clear' });
    return true;
  }

  private processLineClearEnd(): void {
    const clearedRows = [...this.linesToClear].sort((a, b) => a - b);
    const topRow = clearedRows[0] ?? Math.floor(ROWS / 2);

    this.board.removeRows(clearedRows);

    this.lines += clearedRows.length;
    this.combo++;
    this.forgiveExplosions(clearedRows.length);

    const gained = lineClearScore(clearedRows.length, this.combo, this.bonusTimeActive);
    this.addScore(gained, {
      col: this.currentPiece ? this.currentPiece.x + 1 : COLS / 2,
      row: topRow,
    });

    if (this.combo > 1) {
      this.emit({
        type: 'banner',
        text: `${this.combo} COMBO!`,
        variant: 'combo',
        durationMs: 1000,
      });
    }

    if (this.pendingDefuses > 0) {
      this.addScore(this.pendingDefuses * SCORE.perDefuse, {
        col: COLS / 2,
        row: topRow - 2,
      });
      this.defuseChain += this.pendingDefuses;
      if (this.defuseChain >= RULES.bonusChainRequired) this.activateBonusTime();
    }

    if (this.pendingAllClear) this.triggerAllClear();

    this.linesToClear = [];
    this.clearAnimTimer = 0;
    this.emit({ type: 'clearParticles' });

    this.level = levelForLines(this.lines);
    this.emit({ type: 'hudDirty' });
    this.startGarbagePhaseOrSpawn();
  }

  /**
   * Clearing lines walks back the bomb-rate ratchet, so a good recovery run can
   * actually undo the damage from an earlier mistake.
   */
  private forgiveExplosions(clearedRows: number): void {
    if (this.explosions === 0) {
      this.linesTowardForgiveness = 0;
      return;
    }
    this.linesTowardForgiveness += clearedRows;
    while (this.linesTowardForgiveness >= RULES.linesPerExplosionForgiven && this.explosions > 0) {
      this.linesTowardForgiveness -= RULES.linesPerExplosionForgiven;
      this.explosions--;
    }
  }

  /** Defusing a bomb at the very last moment evacuates the whole board. */
  private triggerAllClear(): void {
    const occupied = this.board.occupiedIndices();
    this.pendingAllClear = false;
    if (occupied.length === 0) return;

    this.emit({ type: 'clearParticles' });
    const sampleStep = Math.max(1, Math.ceil(occupied.length / 12));
    for (let i = 0; i < occupied.length; i += sampleStep) {
      const idx = occupied[i];
      if (idx === undefined) continue;
      const cell = this.board.cellAt(idx);
      if (!cell) continue;
      this.emit({
        type: 'burst',
        col: idx % COLS,
        row: Math.floor(idx / COLS),
        colorIdx: cell.colorIdx,
        count: 1,
      });
    }
    for (const idx of occupied) this.board.setRaw(idx, 0);

    this.emit({ type: 'flash', strength: 0.35 });
    this.emit({ type: 'shake', ms: 120 });
    this.addScore(occupied.length * SCORE.perAllClearCell);
    this.addScore(SCORE.allClearBonus);
    this.emit({ type: 'allClearBonus', amount: SCORE.allClearBonus });
    this.emit({
      type: 'banner',
      text: 'PERFECT DEFUSE! ALL CLEAR!',
      variant: 'allClear',
      durationMs: 1400,
    });
    this.emit({ type: 'sfx', sound: 'clear' });
  }

  private activateBonusTime(): void {
    this.bonusTimer = RULES.bonusDurationMs;
    this.defuseChain = 0;
    this.emit({
      type: 'banner',
      text: 'BONUS TIME! SCORE x2',
      variant: 'bonus',
      durationMs: 2200,
    });
    this.emit({ type: 'hudDirty' });
  }

  /* ------------------------------------------------------------------ *
   * Bombs & garbage
   * ------------------------------------------------------------------ */

  /** Returns false once the run has ended as a result of this tick. */
  private updateBombs(deltaTime: number): boolean {
    const { explodedCount, blastCells } = this.board.tickBombs(deltaTime);
    if (explodedCount === 0) return true;

    this.emit({ type: 'flash', strength: 0.8 });
    this.emit({ type: 'shake', ms: 500 });
    this.emit({ type: 'sfx', sound: 'explode' });

    this.explosions += explodedCount;
    this.linesTowardForgiveness = 0;
    this.combo = 0;

    const newGarbage = garbageRowsForExplosion(this.explosions) * explodedCount;
    this.pendingGarbage += newGarbage * RULES.garbagePerRow;

    for (const idx of blastCells) {
      const cell = this.board.cellAt(idx);
      if (!cell) continue;
      this.emit({
        type: 'burst',
        col: idx % COLS,
        row: Math.floor(idx / COLS),
        colorIdx: cell.colorIdx,
        count: 6,
      });
      this.board.setRaw(idx, 0);
    }

    this.emit({
      type: 'banner',
      text: `EXPLOSION! +${this.pendingGarbageRows} GARBAGE`,
      variant: 'explosion',
      durationMs: 1650,
    });
    this.emit({ type: 'hudDirty' });

    this.board.collapseColumns();

    if (!this.beginLineClear() && !this.currentPiece && this.clearAnimTimer <= 0) {
      this.startGarbagePhaseOrSpawn();
    }
    return !this.isGameOver;
  }

  /** Raise queued garbage (if enough has accumulated), then spawn the next piece. */
  private startGarbagePhaseOrSpawn(): void {
    if (this.pendingGarbage >= RULES.garbagePerRow) {
      this.phase = Phase.Garbage;
      if (this.board.isTopRowOccupied()) {
        this.triggerGameOver('Buried by garbage');
        return;
      }
      this.board.riseGarbageRow(this.garbageGapCol);
      this.pendingGarbage -= RULES.garbagePerRow;
      // A wave keeps one gap column; the next wave picks a fresh one.
      if (this.pendingGarbage < RULES.garbagePerRow) this.garbageGapCol = this.rng.int(COLS);
      this.emit({ type: 'hudDirty' });
      if (this.beginLineClear()) return;
    }
    if (!this.isGameOver) this.spawnFromQueue();
  }

  /* ------------------------------------------------------------------ *
   * Scoring
   * ------------------------------------------------------------------ */

  private addScore(amount: number, floatAt?: { col: number; row: number }): void {
    if (amount === 0) return;
    this.score += amount;
    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.emit({ type: 'highScore', value: this.highScore });
    }
    if (floatAt && amount > 0) {
      this.emit({
        type: 'floatingText',
        col: floatAt.col,
        row: floatAt.row,
        text: `+${amount}`,
        color: '#4ade80',
      });
    }
    this.emit({ type: 'hudDirty' });
  }

  /* ------------------------------------------------------------------ *
   * Player actions
   * ------------------------------------------------------------------ */

  moveHorizontal(direction: -1 | 1): void {
    if (!this.acceptsInput) return;
    const piece = this.currentPiece;
    if (!piece) return;
    if (this.board.collides(piece.x + direction, piece.y, piece.shape)) return;
    piece.x += direction;
    this.emit({ type: 'sfx', sound: 'move' });
  }

  rotate(): void {
    if (!this.acceptsInput) return;
    const piece = this.currentPiece;
    if (!piece) return;

    const rotated = rotateMatrix(piece.shape);
    for (const offset of ROTATION_KICKS) {
      if (this.board.collides(piece.x + offset, piece.y, rotated)) continue;
      piece.x += offset;
      piece.shape = rotated;
      if (piece.bombPos) piece.bombPos = rotateBombPos(piece.bombPos, rotated);
      this.emit({ type: 'sfx', sound: 'rotate' });
      return;
    }
  }

  setSoftDropping(active: boolean): void {
    if (active && (!this.isPlaying || this.isGameOver || this.isPaused || this.isRewinding)) return;
    this.isSoftDropping = active;
  }

  hardDrop(): void {
    if (!this.acceptsInput) return;
    const piece = this.currentPiece;
    if (!piece) return;

    const startRow = piece.y;
    const distance = this.board.dropDistance(piece.x, piece.y, piece.shape);
    piece.y += distance;

    if (distance > 0) {
      this.addScore(distance * SCORE.perHardDropCell, { col: piece.x + 1, row: piece.y });
      this.emit({
        type: 'burst',
        col: piece.x + (piece.shape[0]?.length ?? 1) / 2,
        row: piece.y + 1,
        colorIdx: piece.colorIdx,
        count: 5,
      });
      this.emit({ type: 'shake', ms: 120 });
      this.emit({
        type: 'hardDropTrail',
        col: piece.x,
        startRow,
        endRow: piece.y,
        width: piece.shape[0]?.length ?? 1,
        colorIdx: piece.colorIdx,
      });
      this.emit({ type: 'sfx', sound: 'hardDrop' });
    }

    this.dropTimer = 0;
    this.lockTimer = 0;
    this.isSoftDropping = false;
    this.finalizeLock();
  }

  /**
   * Stash the falling piece. A bomb keeps its identity and its running fuse,
   * so hold is a placement tool rather than a free defuse button.
   */
  hold(): void {
    if (!this.acceptsInput || !this.canHold) return;
    const piece = this.currentPiece;
    if (!piece) return;

    this.emit({ type: 'sfx', sound: 'hold' });
    const outgoing: QueuedPiece = { key: piece.key, fuseMs: piece.fuseMs };
    const incoming = this.heldPiece;
    this.heldPiece = outgoing;

    if (incoming) this.spawn(incoming);
    else this.spawnFromQueue();

    this.canHold = false;
    this.isSoftDropping = false;
    this.emit({ type: 'hudDirty' });
  }

  /** Ghost row for the current piece, or null when nothing is falling. */
  getGhostRow(): number | null {
    const piece = this.currentPiece;
    if (!piece) return null;
    return piece.y + this.board.dropDistance(piece.x, piece.y, piece.shape);
  }
}
