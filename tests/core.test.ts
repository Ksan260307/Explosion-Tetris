import { describe, expect, it } from 'vitest';
import { COLS } from '../src/core/constants';
import { FP_ONE, floatToFp, fpToFloat, mulFp } from '../src/core/fixedPoint';
import { Xorshift32 } from '../src/core/rng';
import { PieceBag } from '../src/core/pieceBag';
import {
  DIFFICULTY_PRESETS,
  RULES,
  SCORE,
  baseLineScore,
  comboMultiplier,
  garbageRowsForExplosion,
  getBombChance,
  getBombFuseMs,
  getDropInterval,
  levelForLines,
  lineClearScore,
} from '../src/core/rules';
import {
  TETROMINO_KEYS,
  clonePiece,
  createPiece,
  filledCells,
  rotateBombPos,
  rotateMatrix,
} from '../src/core/tetromino';
import { RingBuffer } from '../src/game/history';

describe('Xorshift32', () => {
  it('is deterministic for a given seed', () => {
    const a = new Xorshift32(12345);
    const b = new Xorshift32(12345);
    const drawsA = Array.from({ length: 50 }, () => a.next());
    const drawsB = Array.from({ length: 50 }, () => b.next());
    expect(drawsA).toEqual(drawsB);
  });

  it('produces different streams for different seeds', () => {
    const a = new Xorshift32(1);
    const b = new Xorshift32(2);
    expect(a.next()).not.toBe(b.next());
  });

  it('stays within [0, 1)', () => {
    const rng = new Xorshift32(999);
    for (let i = 0; i < 2000; i++) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('diverges once noise is injected', () => {
    const a = new Xorshift32(777);
    const b = new Xorshift32(777);
    b.injectNoise(3.5);
    expect(a.next()).not.toBe(b.next());
  });

  it('ignores non-finite noise and never latches to a zero state', () => {
    const rng = new Xorshift32(1);
    rng.injectNoise(Number.NaN);
    rng.injectNoise(Number.POSITIVE_INFINITY);
    expect(rng.next()).toBeGreaterThanOrEqual(0);
  });

  it('falls back to a valid seed when given zero', () => {
    const rng = new Xorshift32(0);
    expect(rng.next()).toBeGreaterThan(0);
  });

  it('picks in range and throws on an empty array', () => {
    const rng = new Xorshift32(5);
    for (let i = 0; i < 100; i++) {
      expect(TETROMINO_KEYS).toContain(rng.pick(TETROMINO_KEYS));
      expect(rng.int(10)).toBeLessThan(10);
    }
    expect(() => rng.pick([])).toThrow(/empty/);
  });
});

describe('fixed point', () => {
  it('round-trips whole and fractional values', () => {
    expect(fpToFloat(floatToFp(3))).toBe(3);
    expect(fpToFloat(floatToFp(0.5))).toBeCloseTo(0.5, 4);
    expect(fpToFloat(floatToFp(-2.25))).toBeCloseTo(-2.25, 4);
  });

  it('multiplies in fixed point', () => {
    expect(fpToFloat(mulFp(floatToFp(2), floatToFp(3)))).toBeCloseTo(6, 4);
    expect(mulFp(FP_ONE, FP_ONE)).toBe(FP_ONE);
  });
});

describe('tetromino geometry', () => {
  it('rotates a matrix clockwise', () => {
    expect(
      rotateMatrix([
        [1, 0, 0],
        [1, 1, 1],
      ]),
    ).toEqual([
      [1, 1],
      [1, 0],
      [1, 0],
    ]);
  });

  it('returns to the original after four rotations', () => {
    for (const key of TETROMINO_KEYS) {
      const original = createPiece(key, new Xorshift32(1)).shape;
      let shape = original;
      for (let i = 0; i < 4; i++) shape = rotateMatrix(shape);
      expect(shape).toEqual(original);
    }
  });

  it('keeps the bomb on a filled cell through a rotation', () => {
    for (const key of TETROMINO_KEYS) {
      const rng = new Xorshift32(11);
      const piece = createPiece(key, rng, 10_000);
      let shape = piece.shape;
      let bomb = piece.bombPos!;
      // Four rotations must keep landing on a filled cell, and return home.
      for (let i = 0; i < 4; i++) {
        shape = rotateMatrix(shape);
        bomb = rotateBombPos(bomb, shape);
        expect(shape[bomb.r]?.[bomb.c]).toBe(1);
      }
      expect(bomb).toEqual(piece.bombPos);
    }
  });

  it('always places the bomb on a filled cell', () => {
    const rng = new Xorshift32(31);
    for (let i = 0; i < 200; i++) {
      const key = rng.pick(TETROMINO_KEYS);
      const piece = createPiece(key, rng, 10_000);
      expect(piece.bombPos).not.toBeNull();
      expect(piece.shape[piece.bombPos!.r]?.[piece.bombPos!.c]).toBe(1);
    }
  });

  it('leaves unarmed pieces without a bomb', () => {
    const piece = createPiece('T', new Xorshift32(1), null);
    expect(piece.bombPos).toBeNull();
  });

  it('spawns roughly centred', () => {
    for (const key of TETROMINO_KEYS) {
      const piece = createPiece(key, new Xorshift32(1));
      expect(piece.x).toBeGreaterThanOrEqual(0);
      expect(piece.x + (piece.shape[0]?.length ?? 0)).toBeLessThanOrEqual(COLS);
      expect(piece.y).toBe(0);
    }
  });

  it('clones pieces without sharing shape rows', () => {
    const piece = createPiece('L', new Xorshift32(1), 10_000);
    const copy = clonePiece(piece);
    copy.shape[0]![0] = 9;
    copy.bombPos!.r = 99;
    expect(piece.shape[0]![0]).not.toBe(9);
    expect(piece.bombPos?.r).not.toBe(99);
  });

  it('lists the filled cells of a shape', () => {
    expect(filledCells([[1, 0, 1]])).toEqual([
      { r: 0, c: 0 },
      { r: 0, c: 2 },
    ]);
  });
});

describe('progression rules', () => {
  it('levels up on the configured line interval', () => {
    expect(levelForLines(0)).toBe(1);
    expect(levelForLines(RULES.linesPerLevel - 1)).toBe(1);
    expect(levelForLines(RULES.linesPerLevel)).toBe(2);
    expect(levelForLines(RULES.linesPerLevel * 2)).toBe(3);
  });

  it('scales garbage with the number of past explosions', () => {
    expect(garbageRowsForExplosion(0)).toBe(RULES.baseGarbageRowsPerExplosion);
    expect(garbageRowsForExplosion(RULES.explosionsPerExtraGarbage)).toBe(
      RULES.baseGarbageRowsPerExplosion + 1,
    );
  });

  it('raises the bomb chance with level and past explosions', () => {
    expect(getBombChance(1, 0, 'normal')).toBeCloseTo(RULES.baseBombChance, 5);
    expect(getBombChance(3, 0, 'normal')).toBeGreaterThan(getBombChance(1, 0, 'normal'));
    expect(getBombChance(1, 4, 'normal')).toBeGreaterThan(getBombChance(1, 0, 'normal'));
  });

  it('clamps the bomb chance to its configured bounds', () => {
    expect(getBombChance(99, 99, 'chaos')).toBe(RULES.maxBombChance);
    expect(getBombChance(1, 0, 'easy')).toBeGreaterThanOrEqual(RULES.minBombChance);
  });

  it('shortens the fuse once bombs get common', () => {
    expect(getBombFuseMs(1, 0, 'normal')).toBe(RULES.normalFuseMs);
    expect(getBombFuseMs(10, 10, 'chaos')).toBe(RULES.shortFuseMs);
  });

  it('speeds the drop up with level and never goes below the floor', () => {
    const easy = getDropInterval(1, 0, 'easy', false);
    const normal = getDropInterval(1, 0, 'normal', false);
    const hard = getDropInterval(1, 0, 'hard', false);
    expect(easy).toBeGreaterThan(normal);
    expect(hard).toBeLessThan(normal);
    expect(getDropInterval(5, 0, 'normal', false)).toBeLessThan(normal);
    expect(getDropInterval(99, 99, 'chaos', false)).toBeGreaterThanOrEqual(RULES.minDropInterval);
  });

  it('speeds the drop up during bonus time rather than slowing it', () => {
    const base = getDropInterval(3, 0, 'normal', false);
    const bonus = getDropInterval(3, 0, 'normal', true);
    expect(bonus).toBeCloseTo(base * RULES.bonusDropMultiplier, 5);
    expect(bonus).toBeLessThan(base);
  });

  it('never lets the bomb rate spiral out of reach', () => {
    // Four explosions used to mean a 60% spawn rate with a halved fuse.
    expect(getBombChance(1, 4, 'normal')).toBeLessThan(RULES.shortFuseThreshold);
    expect(getBombFuseMs(1, 4, 'normal')).toBe(RULES.normalFuseMs);
  });

  it('exposes a preset for every difficulty', () => {
    expect(Object.keys(DIFFICULTY_PRESETS)).toEqual(['easy', 'normal', 'hard', 'chaos']);
  });

  it('rewards clearing more rows at once', () => {
    expect(baseLineScore(1)).toBe(100);
    expect(baseLineScore(2)).toBe(300);
    expect(baseLineScore(3)).toBe(500);
    expect(baseLineScore(4)).toBe(800);
    // Four singles must be worth strictly less than one quadruple.
    expect(baseLineScore(1) * 4).toBeLessThan(baseLineScore(4));
    expect(baseLineScore(0)).toBe(0);
    expect(baseLineScore(6)).toBe(800 + 2 * SCORE.extraLine);
  });

  it('grows the score with the combo chain and caps the multiplier', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBeCloseTo(1.1, 5);
    expect(comboMultiplier(50)).toBeCloseTo(1 + SCORE.maxComboSteps * SCORE.comboStep, 5);
  });

  it('applies combo and bonus-time multipliers to line scores', () => {
    expect(lineClearScore(1, 1, false)).toBe(100);
    expect(lineClearScore(1, 3, false)).toBe(Math.floor(100 * 1.2));
    expect(lineClearScore(2, 1, true)).toBe(300 * RULES.bonusScoreMultiplier);
  });
});

describe('PieceBag', () => {
  it('deals each of the seven pieces once per bag', () => {
    const bag = new PieceBag(new Xorshift32(5));
    const drawn = Array.from({ length: 7 }, () => bag.next());
    expect(new Set(drawn).size).toBe(7);
    expect([...drawn].sort()).toEqual([...TETROMINO_KEYS].sort());
  });

  it('bounds the drought between two copies of a piece', () => {
    const bag = new PieceBag(new Xorshift32(99));
    const draws = Array.from({ length: 700 }, () => bag.next());
    let worstGap = 0;
    const lastSeen = new Map<string, number>();
    draws.forEach((key, i) => {
      const previous = lastSeen.get(key);
      if (previous !== undefined) worstGap = Math.max(worstGap, i - previous);
      lastSeen.set(key, i);
    });
    // Worst case is first-of-one-bag to last-of-the-next: 12 pieces in
    // between, so the draw indices are at most 13 apart.
    expect(worstGap).toBeLessThanOrEqual(13);
  });

  it('produces every piece with roughly equal frequency', () => {
    const bag = new PieceBag(new Xorshift32(1234));
    const counts = new Map<string, number>();
    for (let i = 0; i < 7000; i++) {
      const key = bag.next();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const key of TETROMINO_KEYS) {
      expect(counts.get(key)).toBe(1000);
    }
  });

  it('restores its remaining contents from a snapshot', () => {
    const bag = new PieceBag(new Xorshift32(8));
    bag.next();
    bag.next();
    const saved = bag.snapshot();
    const expected = [bag.next(), bag.next(), bag.next()];

    bag.restore(saved);
    expect([bag.next(), bag.next(), bag.next()]).toEqual(expected);
  });

  it('starts a fresh bag after a reset', () => {
    const bag = new PieceBag(new Xorshift32(2));
    bag.next();
    bag.reset();
    const drawn = Array.from({ length: 7 }, () => bag.next());
    expect(new Set(drawn).size).toBe(7);
  });
});

describe('RingBuffer', () => {
  it('pops in reverse insertion order', () => {
    const buffer = new RingBuffer<number>(4);
    buffer.push(1);
    buffer.push(2);
    expect(buffer.size).toBe(2);
    expect(buffer.pop()).toBe(2);
    expect(buffer.pop()).toBe(1);
    expect(buffer.pop()).toBeUndefined();
    expect(buffer.isEmpty).toBe(true);
  });

  it('overwrites the oldest entries at capacity', () => {
    const buffer = new RingBuffer<number>(3);
    for (const value of [1, 2, 3, 4, 5]) buffer.push(value);
    expect(buffer.size).toBe(3);
    expect([buffer.pop(), buffer.pop(), buffer.pop()]).toEqual([5, 4, 3]);
    expect(buffer.pop()).toBeUndefined();
  });

  it('supports interleaved pushes and pops', () => {
    const buffer = new RingBuffer<number>(3);
    buffer.push(1);
    buffer.push(2);
    expect(buffer.pop()).toBe(2);
    buffer.push(3);
    buffer.push(4);
    expect([buffer.pop(), buffer.pop()]).toEqual([4, 3]);
    expect(buffer.pop()).toBe(1);
  });

  it('clears back to empty', () => {
    const buffer = new RingBuffer<number>(2);
    buffer.push(1);
    buffer.clear();
    expect(buffer.isEmpty).toBe(true);
    expect(buffer.pop()).toBeUndefined();
  });

  it('rejects a non-positive capacity', () => {
    expect(() => new RingBuffer<number>(0)).toThrow(/capacity/);
  });
});
