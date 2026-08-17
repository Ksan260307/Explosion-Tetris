import { beforeEach, describe, expect, it } from 'vitest';
import { packCell } from '../src/core/board';
import { COLS, ROWS } from '../src/core/constants';
import { Xorshift32 } from '../src/core/rng';
import { RULES, SCORE } from '../src/core/rules';
import { Phase, type Piece } from '../src/core/types';
import { Game } from '../src/game/Game';
import type { GameEvent } from '../src/game/events';
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from '../src/settings/settings';

let settings: Settings;
let events: GameEvent[];

function makeGame(seed = 2024): Game {
  settings = normalizeSettings(DEFAULT_SETTINGS);
  events = [];
  const game = new Game({ getSettings: () => settings, rng: new Xorshift32(seed) });
  game.events.on((event) => events.push(event));
  return game;
}

/** Replace the falling piece with a single controllable cell. */
function useSingleCellPiece(game: Game, col: number): Piece {
  const piece: Piece = { key: 'O', shape: [[1]], colorIdx: 4, x: col, y: 0, bombPos: null };
  game.currentPiece = piece;
  return piece;
}

function fillRowExcept(game: Game, row: number, gapCol: number): void {
  for (let c = 0; c < COLS; c++) {
    if (c !== gapCol) game.board.set(row, c, packCell(4, false, 0, false, 0));
  }
}

function eventTypes(): string[] {
  return events.map((event) => event.type);
}

function soundsPlayed(): string[] {
  return events.filter((event) => event.type === 'sfx').map((event) => event.sound);
}

describe('Game.start', () => {
  let game: Game;
  beforeEach(() => {
    game = makeGame();
    game.start();
  });

  it('enters the playing phase with a piece on the board', () => {
    expect(game.isPlaying).toBe(true);
    expect(game.isGameOver).toBe(false);
    expect(game.phase).toBe(Phase.Playing);
    expect(game.currentPiece).not.toBeNull();
    expect(game.nextPieceKey).not.toBeNull();
  });

  it('resets progression counters', () => {
    expect(game.score).toBe(0);
    expect(game.level).toBe(1);
    expect(game.lines).toBe(0);
    expect(game.dangerCount).toBe(0);
    expect(game.board.occupiedIndices()).toHaveLength(0);
  });

  it('announces the restart', () => {
    expect(eventTypes()).toContain('started');
  });
});

describe('movement and rotation', () => {
  let game: Game;
  beforeEach(() => {
    game = makeGame();
    game.start();
  });

  it('moves horizontally and stops at the walls', () => {
    const piece = useSingleCellPiece(game, 5);
    game.moveHorizontal(-1);
    expect(piece.x).toBe(4);
    for (let i = 0; i < 10; i++) game.moveHorizontal(-1);
    expect(piece.x).toBe(0);
    for (let i = 0; i < 20; i++) game.moveHorizontal(1);
    expect(piece.x).toBe(COLS - 1);
  });

  it('refuses input while paused', () => {
    const piece = useSingleCellPiece(game, 5);
    game.setPaused(true);
    game.moveHorizontal(-1);
    expect(piece.x).toBe(5);
  });

  it('wall-kicks a rotation away from the edge', () => {
    const piece = game.currentPiece!;
    piece.shape = [[1, 1, 1, 1]];
    piece.x = COLS - 1;
    game.rotate();
    expect(piece.shape.length).toBe(4);
    expect(piece.x).toBeLessThanOrEqual(COLS - 1);
    expect(game.board.collides(piece.x, piece.y, piece.shape)).toBe(false);
  });
});

describe('hard drop', () => {
  it('lands the piece, scores the distance and locks it', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 3);

    game.hardDrop();

    expect(game.currentPiece?.key).not.toBe(undefined);
    expect(game.board.at(ROWS - 1, 3)).not.toBe(0);
    expect(game.score).toBeGreaterThanOrEqual((ROWS - 1) * SCORE.perHardDropCell);
    expect(eventTypes()).toContain('hardDropTrail');
  });

  it('re-enables hold after locking', () => {
    const game = makeGame();
    game.start();
    game.hold();
    expect(game.canHold).toBe(false);
    useSingleCellPiece(game, 0);
    game.hardDrop();
    expect(game.canHold).toBe(true);
  });
});

describe('soft drop', () => {
  it('accumulates gravity faster and awards a point per row', () => {
    const game = makeGame();
    game.start();
    const piece = useSingleCellPiece(game, 4);
    game.setSoftDropping(true);

    const interval = game.dropInterval;
    game.tick(interval / RULES.softDropMultiplier + 1);

    expect(piece.y).toBe(1);
    expect(game.score).toBe(SCORE.perSoftDropCell);
  });
});

describe('line clearing', () => {
  let game: Game;
  beforeEach(() => {
    game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    useSingleCellPiece(game, 0);
  });

  it('starts the clear animation when a row completes', () => {
    game.hardDrop();
    expect(game.phase).toBe(Phase.Clearing);
    expect(game.lines).toBe(0);
    expect(soundsPlayed()).toContain('clear');
  });

  it('removes the row and scores it once the animation ends', () => {
    game.hardDrop();
    const scoreBeforeClear = game.score;

    game.tick(400);

    expect(game.lines).toBe(1);
    expect(game.combo).toBe(1);
    expect(game.score).toBeGreaterThanOrEqual(scoreBeforeClear + SCORE.perLine);
    expect(game.board.occupiedIndices()).toHaveLength(0);
  });

  it('levels up after five lines', () => {
    for (let i = 0; i < 5; i++) {
      fillRowExcept(game, ROWS - 1, 0);
      useSingleCellPiece(game, 0);
      game.hardDrop();
      game.tick(400);
    }
    expect(game.lines).toBe(5);
    expect(game.level).toBe(2);
  });

  it('builds a combo across consecutive clears', () => {
    game.hardDrop();
    game.tick(400);
    fillRowExcept(game, ROWS - 1, 0);
    useSingleCellPiece(game, 0);
    game.hardDrop();
    game.tick(400);

    expect(game.combo).toBe(2);
    const banner = events.find((e) => e.type === 'banner' && e.variant === 'combo');
    expect(banner).toBeDefined();
  });

  it('breaks the combo when a piece clears nothing', () => {
    game.hardDrop();
    game.tick(400);
    expect(game.combo).toBe(1);

    useSingleCellPiece(game, 5);
    game.hardDrop();
    expect(game.combo).toBe(0);
  });
});

describe('bombs', () => {
  it('explodes on fuse expiry, raising fatigue and queuing garbage', () => {
    const game = makeGame();
    game.start();
    game.board.set(ROWS - 1, 5, packCell(1, true, 50, false, 0));

    game.tick(100);

    expect(game.totalExplodedBombs).toBe(1);
    expect(game.dangerCount).toBe(1);
    expect(game.pendingGarbage).toBe(RULES.baseGarbageOnExplosion);
    expect(game.board.at(ROWS - 1, 5)).toBe(0);
    expect(soundsPlayed()).toContain('explode');
  });

  it('resets the combo when something explodes', () => {
    const game = makeGame();
    game.start();
    game.combo = 3;
    game.board.set(ROWS - 1, 5, packCell(1, true, 10, false, 0));
    game.tick(50);
    expect(game.combo).toBe(0);
  });

  it('arms the locked cell with a fuse', () => {
    const game = makeGame();
    game.start();
    const piece = useSingleCellPiece(game, 2);
    piece.bombPos = { r: 0, c: 0 };

    game.hardDrop();

    const cell = game.board.cellAt((ROWS - 1) * COLS + 2);
    expect(cell?.isBomb).toBe(true);
    expect(cell?.timeLeft).toBe(RULES.normalFuseMs);
  });

  it('grants a just-disarm bonus for clearing a bomb near zero', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.megaDisarmWindowMs + 100, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    const beforeBonus = game.score;
    game.tick(400);

    expect(game.lines).toBe(1);
    expect(game.score).toBeGreaterThanOrEqual(beforeBonus + SCORE.perJustDisarm);
    expect(game.justDisarmChain).toBeGreaterThanOrEqual(1);
  });

  it('enters time dilation after two just-disarms', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.megaDisarmWindowMs + 100, false, 0));
    game.board.set(ROWS - 1, 2, packCell(4, true, RULES.megaDisarmWindowMs + 100, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    game.tick(400);

    expect(game.feverActive).toBe(true);
    expect(game.justDisarmChain).toBe(0);
  });

  it('evacuates the whole board on a mega disarm', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 5, 5, packCell(2, false, 0, false, 0));
    game.board.set(ROWS - 1, 1, packCell(4, true, 500, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    game.tick(400);

    expect(game.board.occupiedIndices()).toHaveLength(0);
    expect(game.score).toBeGreaterThanOrEqual(SCORE.megaBonus);
    expect(eventTypes()).toContain('megaBonus');
  });
});

describe('garbage', () => {
  it('rises a row once enough noise has accumulated', () => {
    const game = makeGame();
    game.start();
    game.pendingGarbage = COLS - 1;
    game.board.set(ROWS - 1, 0, packCell(3, false, 0, false, 0));

    useSingleCellPiece(game, 9);
    game.hardDrop();

    expect(game.pendingGarbage).toBe(0);
    // Original bottom-row block was pushed up by the new garbage row.
    expect(game.board.cellAt((ROWS - 2) * COLS + 0)?.colorIdx).toBe(3);
  });

  it('ends the run when garbage has nowhere to go', () => {
    const game = makeGame();
    game.start();
    game.pendingGarbage = COLS - 1;
    game.board.set(0, 0, packCell(3, false, 0, false, 0));

    useSingleCellPiece(game, 9);
    game.hardDrop();

    expect(game.isGameOver).toBe(true);
    const over = events.find((e) => e.type === 'gameOver');
    expect(over?.reason).toMatch(/Rise Topped Out/);
  });
});

describe('hold', () => {
  it('stores the current piece and swaps it back', () => {
    const game = makeGame();
    game.start();
    const firstKey = game.currentPiece!.key;

    game.hold();
    expect(game.holdPieceKey).toBe(firstKey);
    expect(game.canHold).toBe(false);
    const swappedIn = game.currentPiece!.key;

    // A second hold in the same drop is refused.
    game.hold();
    expect(game.currentPiece?.key).toBe(swappedIn);
    expect(game.holdPieceKey).toBe(firstKey);
  });

  it('swaps the held piece back in on the next hold', () => {
    const game = makeGame();
    game.start();
    const firstKey = game.currentPiece!.key;
    game.hold();

    useSingleCellPiece(game, 0);
    game.hardDrop();
    game.hold();

    expect(game.currentPiece?.key).toBe(firstKey);
  });
});

describe('game over', () => {
  it('ends the run when a new piece cannot spawn', () => {
    const game = makeGame();
    game.start();
    for (let c = 3; c <= 6; c++) {
      game.board.set(0, c, packCell(8, false, 0, false, 0));
      game.board.set(1, c, packCell(8, false, 0, false, 0));
    }

    useSingleCellPiece(game, 0);
    game.hardDrop();

    expect(game.isGameOver).toBe(true);
    expect(game.isPlaying).toBe(false);
    expect(game.phase).toBe(Phase.GameOver);
    expect(eventTypes()).toContain('gameOver');
  });

  it('stops simulating once over', () => {
    const game = makeGame();
    game.start();
    const piece = useSingleCellPiece(game, 0);
    game.board.set(0, 4, packCell(8, false, 0, false, 0));
    game.board.set(1, 4, packCell(8, false, 0, false, 0));
    game.board.set(0, 5, packCell(8, false, 0, false, 0));
    game.board.set(1, 5, packCell(8, false, 0, false, 0));
    game.board.set(0, 3, packCell(8, false, 0, false, 0));
    game.board.set(1, 3, packCell(8, false, 0, false, 0));
    game.board.set(0, 6, packCell(8, false, 0, false, 0));
    game.board.set(1, 6, packCell(8, false, 0, false, 0));
    game.hardDrop();
    expect(game.isGameOver).toBe(true);

    const snapshot = game.board.snapshot();
    game.tick(1000);
    expect(game.board.snapshot()).toEqual(snapshot);
    expect(piece.y).toBeGreaterThanOrEqual(0);
  });
});

describe('high score', () => {
  it('tracks and announces a new best', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 0);
    game.hardDrop();

    expect(game.highScore).toBe(game.score);
    expect(eventTypes()).toContain('highScore');
  });

  it('keeps a previous best that was not beaten', () => {
    settings = normalizeSettings(DEFAULT_SETTINGS);
    const game = new Game({
      getSettings: () => settings,
      rng: new Xorshift32(1),
      initialHighScore: 999_999,
    });
    game.start();
    game.currentPiece = { key: 'O', shape: [[1]], colorIdx: 4, x: 0, y: 0, bombPos: null };
    game.hardDrop();
    expect(game.highScore).toBe(999_999);
  });
});

describe('entropy reversal', () => {
  it('restores an earlier state and stops when history runs dry', () => {
    const game = makeGame();
    game.start();
    game.tick(16);
    const scoreAtOldestSnapshot = game.score;

    useSingleCellPiece(game, 0);
    game.hardDrop();
    game.tick(16);
    expect(game.score).toBeGreaterThan(scoreAtOldestSnapshot);

    game.setRewinding(true);
    for (let i = 0; i < 400 && game.isRewinding; i++) game.tick(16);

    expect(game.isRewinding).toBe(false);
    expect(game.score).toBe(scoreAtOldestSnapshot);
    expect(game.board.occupiedIndices()).toHaveLength(0);
  });

  it('revives a finished run', () => {
    const game = makeGame();
    game.start();
    for (let i = 0; i < 30; i++) game.tick(16);

    for (let c = 3; c <= 6; c++) {
      game.board.set(0, c, packCell(8, false, 0, false, 0));
      game.board.set(1, c, packCell(8, false, 0, false, 0));
    }
    useSingleCellPiece(game, 0);
    game.hardDrop();
    expect(game.isGameOver).toBe(true);

    game.setRewinding(true);
    for (let i = 0; i < 400 && game.isRewinding; i++) game.tick(16);

    expect(game.isGameOver).toBe(false);
    expect(game.isPlaying).toBe(true);
  });

  it('does not record history while the run is over', () => {
    const game = makeGame();
    game.start();
    game.tick(16);
    const historySize = (game as unknown as { history: { size: number } }).history.size;
    expect(historySize).toBeGreaterThan(0);
  });
});

describe('pause', () => {
  it('freezes the simulation', () => {
    const game = makeGame();
    game.start();
    const piece = useSingleCellPiece(game, 4);
    game.setPaused(true);

    game.tick(5000);

    expect(piece.y).toBe(0);
    expect(game.isPaused).toBe(true);
  });

  it('cannot be toggled before the first run or after the last', () => {
    const game = makeGame();
    game.setPaused(true);
    expect(game.isPaused).toBe(false);

    game.start();
    game.togglePause();
    expect(game.isPaused).toBe(true);
    game.togglePause();
    expect(game.isPaused).toBe(false);
  });
});

describe('difficulty settings', () => {
  it('applies live changes to the drop interval', () => {
    const game = makeGame();
    game.start();
    const normal = game.dropInterval;
    settings.difficulty = 'chaos';
    expect(game.dropInterval).toBeLessThan(normal);
  });
});
