import type { Difficulty } from './types';

export interface DifficultyPreset {
  /** Added to the raw bomb spawn probability. */
  readonly bombChanceOffset: number;
  /** Added to the drop interval in ms; negative values speed the game up. */
  readonly dropOffset: number;
  readonly label: string;
}

export const DIFFICULTY_PRESETS: Readonly<Record<Difficulty, DifficultyPreset>> = {
  easy: { bombChanceOffset: -0.1, dropOffset: 250, label: 'EASY' },
  normal: { bombChanceOffset: 0, dropOffset: 0, label: 'NORMAL' },
  hard: { bombChanceOffset: 0.1, dropOffset: -150, label: 'HARD' },
  chaos: { bombChanceOffset: 0.2, dropOffset: -300, label: 'EXTREME' },
};

export function getDifficultyPreset(difficulty: Difficulty): DifficultyPreset {
  return DIFFICULTY_PRESETS[difficulty];
}

/* ------------------------------------------------------------------ *
 * Tuning constants
 * ------------------------------------------------------------------ */

export const RULES = {
  /** Lines needed per level up. */
  linesPerLevel: 8,
  /** Base drop interval at level 1, in ms. */
  baseDropInterval: 950,
  /** Drop interval removed per level, in ms. */
  dropIntervalPerLevel: 75,
  /** Floor on the drop interval. */
  minDropInterval: 50,
  /** Soft drop multiplies gravity accumulation by this factor. */
  softDropMultiplier: 20,

  /** How many upcoming pieces the player can see. */
  nextQueueLength: 5,

  /* --- Bombs --- */
  baseBombChance: 0.2,
  bombChancePerLevel: 0.05,
  /**
   * Growth per past explosion. Kept small on purpose: at the original 0.10 a
   * mere four explosions pushed the spawn rate past 60% with a halved fuse,
   * which no amount of skill could climb back out of.
   */
  bombChancePerExplosion: 0.03,
  minBombChance: 0.01,
  maxBombChance: 0.6,
  /** Clearing this many lines forgives one past explosion. */
  linesPerExplosionForgiven: 10,
  /** Above this spawn chance, fuses are shortened. */
  shortFuseThreshold: 0.45,
  /** Fuses start on spawn, so they allow for the fall as well as the stack. */
  normalFuseMs: 12_000,
  shortFuseMs: 7_000,

  /** Each past explosion permanently shaves this much off the drop interval. */
  explosionSpeedPenaltyPerBomb: 1,
  maxExplosionSpeedPenalty: 360,

  /* --- Garbage --- */
  baseGarbageRowsPerExplosion: 2,
  /** Every N past explosions adds one more garbage row per explosion. */
  explosionsPerExtraGarbage: 3,
  /** Queued garbage needed to push one row up. */
  garbagePerRow: 9,

  /* --- Defusing --- */
  /** Fuse remaining (ms) that still counts as a defuse bonus. */
  defuseWindowMs: 1500,
  /**
   * Fuse remaining (ms) that triggers the board-wide all clear. Deliberately
   * tight: the original 1000ms window sat inside the 1200ms defuse window, so
   * essentially every clutch clear also wiped the board for a huge bonus.
   */
  allClearWindowMs: 400,
  /** Defuses needed to enter bonus time. */
  bonusChainRequired: 2,
  bonusDurationMs: 12_000,
  /** Bonus time speeds the fall up — the reward comes with real pressure. */
  bonusDropMultiplier: 0.7,
  bonusScoreMultiplier: 2,

  /* --- Rewind --- */
  /** Fraction of the score forfeited each time rewind is used. */
  rewindScorePenalty: 0.1,

  /** Lock delay is player-configurable; these bound the setting. */
  minLockDelayMs: 100,
  maxLockDelayMs: 1000,
} as const;

export const SCORE = {
  /** Score by number of rows cleared at once; index 0 is unused. */
  lines: [0, 100, 300, 500, 800] as readonly number[],
  /** Rows beyond four (possible after an explosion) score this each. */
  extraLine: 300,
  /** Each combo step adds this fraction to the line score. */
  comboStep: 0.1,
  /** Combo multiplier stops growing after this many steps. */
  maxComboSteps: 10,
  perDefuse: 900,
  perHardDropCell: 2,
  perSoftDropCell: 1,
  perAllClearCell: 20,
  allClearBonus: 1200,
} as const;

/* ------------------------------------------------------------------ *
 * Derived rules
 * ------------------------------------------------------------------ */

export function levelForLines(lines: number): number {
  return Math.floor(lines / RULES.linesPerLevel) + 1;
}

/** Probability that the next piece spawns armed. */
export function getBombChance(level: number, explosions: number, difficulty: Difficulty): number {
  const raw =
    RULES.baseBombChance +
    (level - 1) * RULES.bombChancePerLevel +
    explosions * RULES.bombChancePerExplosion +
    getDifficultyPreset(difficulty).bombChanceOffset;
  return Math.min(RULES.maxBombChance, Math.max(RULES.minBombChance, raw));
}

export function isShortFuseActive(
  level: number,
  explosions: number,
  difficulty: Difficulty,
): boolean {
  return getBombChance(level, explosions, difficulty) > RULES.shortFuseThreshold;
}

export function getBombFuseMs(level: number, explosions: number, difficulty: Difficulty): number {
  return isShortFuseActive(level, explosions, difficulty) ? RULES.shortFuseMs : RULES.normalFuseMs;
}

export function getExplosionSpeedPenaltyMs(explosions: number): number {
  return Math.min(RULES.maxExplosionSpeedPenalty, explosions * RULES.explosionSpeedPenaltyPerBomb);
}

/** Milliseconds between automatic one-row drops. */
export function getDropInterval(
  level: number,
  explosions: number,
  difficulty: Difficulty,
  bonusActive: boolean,
): number {
  const base =
    RULES.baseDropInterval -
    (level - 1) * RULES.dropIntervalPerLevel -
    getExplosionSpeedPenaltyMs(explosions);
  const interval = Math.max(
    RULES.minDropInterval,
    base + getDifficultyPreset(difficulty).dropOffset,
  );
  return bonusActive ? interval * RULES.bonusDropMultiplier : interval;
}

/** Garbage rows queued by a single explosion. */
export function garbageRowsForExplosion(explosions: number): number {
  return (
    RULES.baseGarbageRowsPerExplosion + Math.floor(explosions / RULES.explosionsPerExtraGarbage)
  );
}

/** Score multiplier from the current combo chain. */
export function comboMultiplier(combo: number): number {
  const steps = Math.min(Math.max(combo - 1, 0), SCORE.maxComboSteps);
  return 1 + steps * SCORE.comboStep;
}

/** Base score for clearing `rowCount` rows at once, before the combo bonus. */
export function baseLineScore(rowCount: number): number {
  if (rowCount <= 0) return 0;
  if (rowCount <= 4) return SCORE.lines[rowCount] ?? 0;
  return (SCORE.lines[4] ?? 0) + (rowCount - 4) * SCORE.extraLine;
}

export function lineClearScore(rowCount: number, combo: number, bonusActive: boolean): number {
  const base = baseLineScore(rowCount) * (bonusActive ? RULES.bonusScoreMultiplier : 1);
  return Math.floor(base * comboMultiplier(combo));
}
