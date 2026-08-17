import { Board, packCell } from '../core/board';
import { COLS, ROWS } from '../core/constants';
import { Xorshift32 } from '../core/rng';
import {
  RULES,
  SCORE,
  getBombChance,
  getBombFuseMs,
  getDangerStage,
  getDropInterval,
  levelForLines,
  lineClearScore,
} from '../core/rules';
import {
  ROTATION_KICKS,
  TETROMINO_KEYS,
  clonePiece,
  createPiece,
  rotateBombPos,
  rotateMatrix,
} from '../core/tetromino';
import { Phase, type Piece, type TetrominoKey } from '../core/types';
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

  /* --- Score & progression --- */
  score = 0;
  highScore = 0;
  level = 1;
  lines = 0;
  combo = 0;

  /* --- UCD-F dynamics --- */
  dangerCount = 0;
  totalExplodedBombs = 0;
  feverTimer = 0;
  justDisarmChain = 0;
  pendingGarbage = 0;

  /* --- Flow control --- */
  phase: Phase = Phase.Ready;
  isPlaying = false;
  isGameOver = false;
  isPaused = false;
  isRewinding = false;

  /* --- Pieces --- */
  currentPiece: Piece | null = null;
  nextPieceKey: TetrominoKey | null = null;
  nextPieceBomb = false;
  holdPieceKey: TetrominoKey | null = null;
  canHold = true;

  /* --- Timers (ms) --- */
  private dropTimer = 0;
  private lockTimer = 0;
  private clearAnimTimer = 0;
  private linesToClear: number[] = [];
  private pendingJustDisarms = 0;
  private pendingMegaClear = false;
  isSoftDropping = false;

  constructor(deps: GameDeps) {
    this.getSettings = deps.getSettings;
    this.rng = deps.rng ?? new Xorshift32();
    this.highScore = deps.initialHighScore ?? 0;
  }

  private emit(event: GameEvent): void {
    this.events.emit(event);
  }

  /* ------------------------------------------------------------------ *
   * Derived state
   * ------------------------------------------------------------------ */

  get feverActive(): boolean {
    return this.feverTimer > 0;
  }

  get dangerStage(): number {
    return getDangerStage(this.dangerCount);
  }

  get dropInterval(): number {
    return getDropInterval(
      this.level,
      this.totalExplodedBombs,
      this.getSettings().difficulty,
      this.feverActive,
    );
  }

  get bombChance(): number {
    return getBombChance(this.level, this.totalExplodedBombs, this.getSettings().difficulty);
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
    this.dangerCount = 0;
    this.totalExplodedBombs = 0;
    this.feverTimer = 0;
    this.justDisarmChain = 0;
    this.pendingGarbage = 0;
    this.pendingJustDisarms = 0;
    this.pendingMegaClear = false;

    this.isGameOver = false;
    this.isPlaying = true;
    this.isPaused = false;
    this.isRewinding = false;
    this.isSoftDropping = false;
    this.phase = Phase.Playing;

    this.dropTimer = 0;
    this.lockTimer = 0;
    this.clearAnimTimer = 0;
    this.linesToClear = [];

    this.holdPieceKey = null;
    this.canHold = true;
    this.currentPiece = null;
    this.nextPieceKey = this.rng.pick(TETROMINO_KEYS);
    this.nextPieceBomb = this.rng.next() < this.bombChance;

    this.history.clear();

    this.emit({ type: 'clearParticles' });
    this.emit({ type: 'started' });
    this.spawnPiece();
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
   * instead of advancing while the E-REV key is held.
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

    if (this.feverTimer > 0) {
      this.feverTimer -= deltaTime;
      if (this.feverTimer <= 0) {
        this.feverTimer = 0;
        this.emit({ type: 'banner', text: 'DILATION END', variant: 'feverEnd', durationMs: 1200 });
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
   * Rewind (Entropy Reversal)
   * ------------------------------------------------------------------ */

  private saveSnapshot(): void {
    this.history.push({
      board: this.board.snapshot(),
      score: this.score,
      level: this.level,
      lines: this.lines,
      combo: this.combo,
      dangerCount: this.dangerCount,
      totalExplodedBombs: this.totalExplodedBombs,
      feverTimer: this.feverTimer,
      justDisarmChain: this.justDisarmChain,
      pendingJustDisarms: this.pendingJustDisarms,
      pendingGarbage: this.pendingGarbage,
      isGameOver: this.isGameOver,
      isPlaying: this.isPlaying,
      isPaused: this.isPaused,
      phase: this.phase,
      dropTimer: this.dropTimer,
      lockTimer: this.lockTimer,
      clearAnimTimer: this.clearAnimTimer,
      linesToClear: [...this.linesToClear],
      nextPieceKey: this.nextPieceKey,
      nextPieceBomb: this.nextPieceBomb,
      holdPieceKey: this.holdPieceKey,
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
    this.dangerCount = snapshot.dangerCount;
    this.totalExplodedBombs = snapshot.totalExplodedBombs;
    this.feverTimer = snapshot.feverTimer;
    this.justDisarmChain = snapshot.justDisarmChain;
    this.pendingJustDisarms = snapshot.pendingJustDisarms;
    this.pendingGarbage = snapshot.pendingGarbage;
    this.isGameOver = snapshot.isGameOver;
    this.isPlaying = snapshot.isPlaying;
    this.isPaused = snapshot.isPaused;
    this.phase = snapshot.phase;
    this.dropTimer = snapshot.dropTimer;
    this.lockTimer = snapshot.lockTimer;
    this.clearAnimTimer = snapshot.clearAnimTimer;
    this.linesToClear = [...snapshot.linesToClear];
    this.nextPieceKey = snapshot.nextPieceKey;
    this.nextPieceBomb = snapshot.nextPieceBomb;
    this.holdPieceKey = snapshot.holdPieceKey;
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
      this.emit({ type: 'sfx', sound: 'rewind' });
    } else {
      this.setRewinding(false);
    }
  }

  /* ------------------------------------------------------------------ *
   * Piece flow
   * ------------------------------------------------------------------ */

  private spawnPiece(fromHold = false, heldKey: TetrominoKey | null = null): void {
    const key = fromHold ? heldKey : this.nextPieceKey;
    if (!key) return;

    const armed = fromHold ? false : this.nextPieceBomb;
    const piece = createPiece(key, this.rng, armed);

    if (this.board.collides(piece.x, piece.y, piece.shape)) {
      this.currentPiece = piece;
      this.triggerGameOver('Zero-Lock Initial Collision');
      return;
    }

    this.currentPiece = piece;
    if (!fromHold) {
      this.nextPieceKey = this.rng.pick(TETROMINO_KEYS);
      this.nextPieceBomb = this.rng.next() < this.bombChance;
    }
    this.phase = Phase.Playing;
    this.emit({ type: 'hudDirty' });
  }

  private finalizeLock(): void {
    const piece = this.currentPiece;
    if (!piece) return;

    this.emit({ type: 'sfx', sound: 'lock' });

    const fuseMs = getBombFuseMs(
      this.level,
      this.totalExplodedBombs,
      this.getSettings().difficulty,
    );

    for (let r = 0; r < piece.shape.length; r++) {
      const row = piece.shape[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue;
        const boardY = piece.y + r;
        const boardX = piece.x + c;
        if (boardY < 0) {
          this.triggerGameOver('Zero-Lock Above bounds');
          return;
        }
        const isBombCell = piece.bombPos?.r === r && piece.bombPos.c === c;
        this.board.set(
          boardY,
          boardX,
          packCell(piece.colorIdx, isBombCell, isBombCell ? fuseMs : 0, false, 0),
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
    this.pendingJustDisarms = 0;
    this.pendingMegaClear = false;
    if (this.linesToClear.length === 0) return false;

    for (const row of this.linesToClear) {
      for (let c = 0; c < COLS; c++) {
        const cell = this.board.cellAt(Board.indexOf(row, c));
        if (!cell) continue;
        if (cell.isBomb && cell.timeLeft <= RULES.justDisarmWindowMs) {
          this.pendingJustDisarms++;
          if (cell.timeLeft <= RULES.megaDisarmWindowMs) this.pendingMegaClear = true;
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

    const gained = lineClearScore(clearedRows.length, this.combo, this.feverActive);
    this.addScore(gained, {
      col: this.currentPiece ? this.currentPiece.x + 1 : COLS / 2,
      row: topRow,
    });

    if (this.combo > 1) {
      const comboBonus = (this.combo - 1) * SCORE.perCombo;
      this.emit({
        type: 'banner',
        text: `${this.combo} COMBO! +${comboBonus}`,
        variant: 'combo',
        durationMs: 1000,
      });
    }

    if (this.pendingJustDisarms > 0) {
      this.addScore(this.pendingJustDisarms * SCORE.perJustDisarm, {
        col: COLS / 2,
        row: topRow - 2,
      });
      this.justDisarmChain += this.pendingJustDisarms;
      if (this.justDisarmChain >= RULES.feverChainRequired) this.activateFever();
    }

    if (this.pendingMegaClear) this.triggerMegaClear();

    this.linesToClear = [];
    this.clearAnimTimer = 0;
    this.emit({ type: 'clearParticles' });

    this.level = levelForLines(this.lines);
    this.emit({ type: 'hudDirty' });
    this.startGarbagePhaseOrSpawn();
  }

  /** Disarming a bomb at the very last second evacuates the whole board. */
  private triggerMegaClear(): void {
    const occupied = this.board.occupiedIndices();
    this.pendingMegaClear = false;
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
    this.addScore(occupied.length * SCORE.perMegaClearedCell);
    this.addScore(SCORE.megaBonus);
    this.emit({ type: 'megaBonus', amount: SCORE.megaBonus });
    this.emit({
      type: 'banner',
      text: 'MEGA DISARM! ALL CLEAR!',
      variant: 'mega',
      durationMs: 1400,
    });
    this.emit({ type: 'sfx', sound: 'clear' });
  }

  private activateFever(): void {
    this.feverTimer = RULES.feverDurationMs;
    this.justDisarmChain = 0;
    this.emit({ type: 'banner', text: 'TIME DILATION x2!', variant: 'fever', durationMs: 2200 });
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

    this.totalExplodedBombs += explodedCount;
    this.combo = 0;
    this.dangerCount += explodedCount;
    this.pendingGarbage += RULES.baseGarbageOnExplosion + this.dangerStage;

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
      text: `FATIGUE LIMIT REACHED! +${this.pendingGarbage} NOISE`,
      variant: 'danger',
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
    if (this.pendingGarbage >= COLS - 1) {
      this.phase = Phase.Garbage;
      if (this.board.isTopRowOccupied()) {
        this.triggerGameOver('E3 Rise Topped Out');
        return;
      }
      this.board.riseGarbageRow(this.rng);
      this.pendingGarbage -= COLS - 1;
      this.emit({ type: 'hudDirty' });
      if (this.beginLineClear()) return;
    }
    if (!this.isGameOver) this.spawnPiece();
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

  hold(): void {
    if (!this.acceptsInput || !this.canHold) return;
    const piece = this.currentPiece;
    if (!piece) return;

    this.emit({ type: 'sfx', sound: 'hold' });
    const outgoing = piece.key;
    if (this.holdPieceKey === null) {
      this.holdPieceKey = outgoing;
      this.spawnPiece();
    } else {
      const incoming = this.holdPieceKey;
      this.holdPieceKey = outgoing;
      this.spawnPiece(true, incoming);
    }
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
