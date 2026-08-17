import { beforeEach, describe, expect, it } from 'vitest';
import { packCell } from '../src/core/board';
import { COLS, ROWS } from '../src/core/constants';
import { Xorshift32 } from '../src/core/rng';
import { RULES, SCORE, baseLineScore } from '../src/core/rules';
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
function useSingleCellPiece(game: Game, col: number, fuseMs: number | null = null): Piece {
  const piece: Piece = {
    key: 'O',
    shape: [[1]],
    colorIdx: 4,
    x: col,
    y: 0,
    bombPos: fuseMs === null ? null : { r: 0, c: 0 },
    fuseMs,
  };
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

function countBombsOnBoard(game: Game): number {
  let bombs = 0;
  for (let i = 0; i < ROWS * COLS; i++) if (game.board.cellAt(i)?.isBomb) bombs++;
  return bombs;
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
  });

  it('fills the next queue', () => {
    expect(game.nextQueue).toHaveLength(RULES.nextQueueLength);
    expect(game.nextPiece).not.toBeNull();
  });

  it('resets progression counters', () => {
    expect(game.score).toBe(0);
    expect(game.level).toBe(1);
    expect(game.lines).toBe(0);
    expect(game.explosions).toBe(0);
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
    expect(game.board.collides(piece.x, piece.y, piece.shape)).toBe(false);
  });
});

describe('hard drop', () => {
  it('lands the piece, scores the distance and locks it', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 3);

    game.hardDrop();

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

    game.tick(game.dropInterval / RULES.softDropMultiplier + 1);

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
    expect(game.score).toBe(scoreBeforeClear + baseLineScore(1));
    expect(game.board.occupiedIndices()).toHaveLength(0);
  });

  it('pays more for clearing several rows at once', () => {
    const single = makeGame(11);
    single.start();
    fillRowExcept(single, ROWS - 1, 0);
    useSingleCellPiece(single, 0);
    single.hardDrop();
    const beforeSingle = single.score;
    single.tick(400);
    const singleGain = single.score - beforeSingle;

    const quad = makeGame(11);
    quad.start();
    for (let r = ROWS - 4; r < ROWS; r++) fillRowExcept(quad, r, 0);
    const piece = quad.currentPiece!;
    piece.shape = [[1], [1], [1], [1]];
    piece.x = 0;
    piece.y = 0;
    piece.bombPos = null;
    quad.hardDrop();
    const beforeQuad = quad.score;
    quad.tick(400);
    const quadGain = quad.score - beforeQuad;

    expect(quad.lines).toBe(4);
    expect(quadGain).toBeGreaterThan(singleGain * 4);
  });

  it('levels up on the configured line interval', () => {
    for (let i = 0; i < RULES.linesPerLevel; i++) {
      fillRowExcept(game, ROWS - 1, 0);
      useSingleCellPiece(game, 0);
      game.hardDrop();
      game.tick(400);
    }
    expect(game.lines).toBe(RULES.linesPerLevel);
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
    expect(events.some((e) => e.type === 'banner' && e.variant === 'combo')).toBe(true);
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
  it('runs the fuse from spawn, while the piece is still falling', () => {
    const game = makeGame();
    game.start();
    const piece = useSingleCellPiece(game, 4, 10_000);

    game.tick(1000);

    expect(piece.fuseMs).toBeLessThanOrEqual(9000);
  });

  it('carries the remaining fuse onto the board when it locks', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 2, 6000);

    game.hardDrop();

    const cell = game.board.cellAt((ROWS - 1) * COLS + 2);
    expect(cell?.isBomb).toBe(true);
    expect(cell?.timeLeft).toBeCloseTo(6000, -2);
  });

  it('explodes on fuse expiry, raising the bomb rate and queuing garbage', () => {
    const game = makeGame();
    game.start();
    game.board.set(ROWS - 1, 5, packCell(1, true, 50, false, 0));

    const rateBefore = game.bombChance;
    game.tick(100);

    expect(game.explosions).toBe(1);
    expect(game.bombChance).toBeGreaterThan(rateBefore);
    expect(game.pendingGarbageRows).toBe(RULES.baseGarbageRowsPerExplosion);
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

  it('grants a defuse bonus for clearing a bomb near zero', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.defuseWindowMs - 100, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    const beforeBonus = game.score;
    game.tick(400);

    expect(game.lines).toBe(1);
    expect(game.score).toBeGreaterThanOrEqual(beforeBonus + SCORE.perDefuse);
    expect(game.defuseChain).toBeGreaterThanOrEqual(1);
  });

  it('does not reward clearing a bomb with plenty of fuse left', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.defuseWindowMs + 3000, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    game.tick(400);

    expect(game.defuseChain).toBe(0);
  });

  it('enters bonus time after two defuses', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.defuseWindowMs - 100, false, 0));
    game.board.set(ROWS - 1, 2, packCell(4, true, RULES.defuseWindowMs - 100, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    game.tick(400);

    expect(game.bonusTimeActive).toBe(true);
    expect(game.defuseChain).toBe(0);
  });

  it('only triggers an all clear inside the tight final window', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 5, 5, packCell(2, false, 0, false, 0));
    // Inside the defuse window but outside the all-clear window.
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.allClearWindowMs + 600, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    game.tick(400);

    expect(game.board.occupiedIndices().length).toBeGreaterThan(0);
    expect(eventTypes()).not.toContain('allClearBonus');
  });

  it('evacuates the whole board on a last-moment defuse', () => {
    const game = makeGame();
    game.start();
    fillRowExcept(game, ROWS - 1, 0);
    game.board.set(ROWS - 5, 5, packCell(2, false, 0, false, 0));
    game.board.set(ROWS - 1, 1, packCell(4, true, RULES.allClearWindowMs - 100, false, 0));
    useSingleCellPiece(game, 0);

    game.hardDrop();
    game.tick(400);

    expect(game.board.occupiedIndices()).toHaveLength(0);
    expect(eventTypes()).toContain('allClearBonus');
  });
});

describe('bomb rate recovery', () => {
  it('forgives past explosions as lines are cleared', () => {
    const game = makeGame();
    game.start();
    game.explosions = 3;

    for (let i = 0; i < RULES.linesPerExplosionForgiven; i++) {
      fillRowExcept(game, ROWS - 1, 0);
      useSingleCellPiece(game, 0);
      game.hardDrop();
      game.tick(400);
    }

    expect(game.explosions).toBe(2);
  });

  it('never drops below zero explosions', () => {
    const game = makeGame();
    game.start();
    for (let i = 0; i < RULES.linesPerExplosionForgiven * 2; i++) {
      fillRowExcept(game, ROWS - 1, 0);
      useSingleCellPiece(game, 0);
      game.hardDrop();
      game.tick(400);
    }
    expect(game.explosions).toBe(0);
  });
});

describe('garbage', () => {
  it('rises a row once enough noise has accumulated', () => {
    const game = makeGame();
    game.start();
    game.pendingGarbage = RULES.garbagePerRow;
    game.board.set(ROWS - 1, 0, packCell(3, false, 0, false, 0));

    useSingleCellPiece(game, 9);
    game.hardDrop();

    expect(game.pendingGarbage).toBe(0);
    expect(game.board.cellAt((ROWS - 2) * COLS + 0)?.colorIdx).toBe(3);
  });

  it('ends the run when garbage has nowhere to go', () => {
    const game = makeGame();
    game.start();
    game.pendingGarbage = RULES.garbagePerRow;
    game.board.set(0, 0, packCell(3, false, 0, false, 0));

    useSingleCellPiece(game, 9);
    game.hardDrop();

    expect(game.isGameOver).toBe(true);
    const over = events.find((e) => e.type === 'gameOver');
    expect(over?.reason).toMatch(/garbage/i);
  });
});

describe('hold', () => {
  it('stores the current piece and swaps it back', () => {
    const game = makeGame();
    game.start();
    const firstKey = game.currentPiece!.key;

    game.hold();
    expect(game.heldPiece?.key).toBe(firstKey);
    expect(game.canHold).toBe(false);
    const swappedIn = game.currentPiece!.key;

    // A second hold in the same drop is refused.
    game.hold();
    expect(game.currentPiece?.key).toBe(swappedIn);
    expect(game.heldPiece?.key).toBe(firstKey);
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

  it('does NOT defuse a bomb — the piece keeps its fuse through hold', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 4, 8000);

    game.hold();
    expect(game.heldPiece?.fuseMs).toBe(8000);

    // Drop a filler piece so hold becomes available again.
    useSingleCellPiece(game, 0);
    game.hardDrop();

    game.hold();
    expect(game.currentPiece?.bombPos).not.toBeNull();
    expect(game.currentPiece?.fuseMs).not.toBeNull();

    game.currentPiece!.shape = [[1]];
    game.currentPiece!.bombPos = { r: 0, c: 0 };
    game.currentPiece!.x = 5;
    game.hardDrop();

    expect(countBombsOnBoard(game)).toBe(1);
  });

  it('keeps the fuse running while a bomb sits in hold', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 4, 8000);
    game.hold();

    game.tick(1000);

    expect(game.heldPiece?.fuseMs).toBeLessThanOrEqual(7000);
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
    for (let c = 3; c <= 6; c++) {
      game.board.set(0, c, packCell(8, false, 0, false, 0));
      game.board.set(1, c, packCell(8, false, 0, false, 0));
    }
    useSingleCellPiece(game, 0);
    game.hardDrop();
    expect(game.isGameOver).toBe(true);

    const snapshot = game.board.snapshot();
    game.tick(1000);
    expect(game.board.snapshot()).toEqual(snapshot);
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
    useSingleCellPiece(game, 0);
    game.hardDrop();
    expect(game.highScore).toBe(999_999);
  });
});

describe('rewind', () => {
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
    expect(game.board.occupiedIndices()).toHaveLength(0);
  });

  it('charges 10% of the score once the rewind is released', () => {
    const game = makeGame();
    game.start();
    for (let i = 0; i < 20; i++) game.tick(16);
    useSingleCellPiece(game, 0);
    game.hardDrop();
    for (let i = 0; i < 5; i++) game.tick(16);

    game.setRewinding(true);
    game.tick(16);
    const restored = game.score;
    game.setRewinding(false);

    expect(game.score).toBe(restored - Math.floor(restored * RULES.rewindScorePenalty));
    expect(events.some((e) => e.type === 'banner' && e.text.includes('REWIND COST'))).toBe(true);
  });

  it('charges nothing when rewind is tapped with no history', () => {
    const game = makeGame();
    game.start();
    useSingleCellPiece(game, 0);
    game.hardDrop();
    const before = game.score;

    game.setRewinding(true);
    game.setRewinding(false);

    expect(game.score).toBe(before);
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

  it('restores the piece queue so the future is not rerolled', () => {
    const game = makeGame();
    game.start();
    for (let i = 0; i < 10; i++) game.tick(16);
    const queueBefore = game.nextQueue.map((piece) => piece.key);

    useSingleCellPiece(game, 0);
    game.hardDrop();
    for (let i = 0; i < 5; i++) game.tick(16);

    game.setRewinding(true);
    for (let i = 0; i < 200 && game.isRewinding; i++) game.tick(16);
    game.setRewinding(false);

    expect(game.nextQueue.map((piece) => piece.key)).toEqual(queueBefore);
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

  it('cannot be toggled before the first run', () => {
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
