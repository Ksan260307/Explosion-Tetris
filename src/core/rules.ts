import type { Difficulty } from './types';

export interface DifficultyPreset {
  /** Added to the raw bomb spawn probability. */
  readonly bombChanceOffset: number;
  /** Added to the drop interval in ms; negative values speed the game up. */
  readonly dropOffset: number;
  readonly label: string;
}

export const DIFFICULTY_PRESETS: Readonly<Record<Difficulty, DifficultyPreset>> = {
  easy: { bombChanceOffset: -0.15, dropOffset: 250, label: 'EASY' },
  normal: { bombChanceOffset: 0, dropOffset: 0, label: 'NORMAL' },
  hard: { bombChanceOffset: 0.15, dropOffset: -150, label: 'HARD' },
  chaos: { bombChanceOffset: 0.3, dropOffset: -300, label: 'CHAOS' },
};

export function getDifficultyPreset(difficulty: Difficulty): DifficultyPreset {
  return DIFFICULTY_PRESETS[difficulty];
}

/* ------------------------------------------------------------------ *
 * Tuning constants
 * ------------------------------------------------------------------ */

export const RULES = {
  /** Lines needed per level up. */
  linesPerLevel: 5,
  /** Base drop interval at level 1, in ms. */
  baseDropInterval: 950,
  /** Drop interval removed per level, in ms. */
  dropIntervalPerLevel: 75,
  /** Floor on the drop interval so the game stays playable. */
  minDropInterval: 80,
  /** Soft drop multiplies gravity accumulation by this factor. */
  softDropMultiplier: 20,

  /** Base bomb spawn probability at level 1. */
  baseBombChance: 0.2,
  bombChancePerLevel: 0.05,
  bombChancePerExplosion: 0.1,
  minBombChance: 0.01,
  maxBombChance: 0.95,
  /** Above this spawn chance, fuses are halved. */
  shortFuseThreshold: 0.5,
  normalFuseMs: 10_000,
  shortFuseMs: 5_000,

  /** Each past explosion permanently shaves this much off the drop interval. */
  explosionSpeedPenaltyPerBomb: 1,
  maxExplosionSpeedPenalty: 360,

  /** Fatigue units per danger phase. */
  dangerPerStage: 2,
  /** Garbage rows queued by an explosion, before the phase bonus. */
  baseGarbageOnExplosion: 2,

  /** Fuse remaining (ms) that still counts as a "just disarm". */
  justDisarmWindowMs: 1200,
  /** Fuse remaining (ms) that triggers the board-wide mega disarm. */
  megaDisarmWindowMs: 1000,
  /** Just-disarms needed to enter time dilation. */
  feverChainRequired: 2,
  feverDurationMs: 12_000,
  /** Time dilation multiplies the drop interval (slower fall). */
  feverDropMultiplier: 1.5,
  /** Time dilation doubles line-clear score. */
  feverScoreMultiplier: 2,

  /** Lock delay is player-configurable; these bound the setting. */
  minLockDelayMs: 100,
  maxLockDelayMs: 1000,
} as const;

export const SCORE = {
  perLine: 100,
  perCombo: 50,
  perJustDisarm: 900,
  perHardDropCell: 2,
  perSoftDropCell: 1,
  perMegaClearedCell: 50,
  megaBonus: 5000,
} as const;

/* ------------------------------------------------------------------ *
 * Derived rules
 * ------------------------------------------------------------------ */

export function levelForLines(lines: number): number {
  return Math.floor(lines / RULES.linesPerLevel) + 1;
}

export function getDangerStage(dangerCount: number): number {
  return Math.floor(dangerCount / RULES.dangerPerStage);
}

/** Probability that the next piece spawns armed. */
export function getBombChance(
  level: number,
  totalExplodedBombs: number,
  difficulty: Difficulty,
): number {
  const raw =
    RULES.baseBombChance +
    (level - 1) * RULES.bombChancePerLevel +
    totalExplodedBombs * RULES.bombChancePerExplosion +
    getDifficultyPreset(difficulty).bombChanceOffset;
  return Math.min(RULES.maxBombChance, Math.max(RULES.minBombChance, raw));
}

export function isShortFuseActive(
  level: number,
  totalExplodedBombs: number,
  difficulty: Difficulty,
): boolean {
  return getBombChance(level, totalExplodedBombs, difficulty) > RULES.shortFuseThreshold;
}

export function getBombFuseMs(
  level: number,
  totalExplodedBombs: number,
  difficulty: Difficulty,
): number {
  return isShortFuseActive(level, totalExplodedBombs, difficulty)
    ? RULES.shortFuseMs
    : RULES.normalFuseMs;
}

export function getExplosionSpeedPenaltyMs(totalExplodedBombs: number): number {
  return Math.min(
    RULES.maxExplosionSpeedPenalty,
    totalExplodedBombs * RULES.explosionSpeedPenaltyPerBomb,
  );
}

/** Milliseconds between automatic one-row drops. */
export function getDropInterval(
  level: number,
  totalExplodedBombs: number,
  difficulty: Difficulty,
  feverActive: boolean,
): number {
  const base =
    RULES.baseDropInterval -
    (level - 1) * RULES.dropIntervalPerLevel -
    getExplosionSpeedPenaltyMs(totalExplodedBombs);
  const interval = Math.max(
    RULES.minDropInterval,
    base + getDifficultyPreset(difficulty).dropOffset,
  );
  return feverActive ? interval * RULES.feverDropMultiplier : interval;
}

export function lineClearScore(rowCount: number, combo: number, feverActive: boolean): number {
  const base = rowCount * SCORE.perLine * (feverActive ? RULES.feverScoreMultiplier : 1);
  const comboBonus = Math.max(0, combo - 1) * SCORE.perCombo;
  return base + comboBonus;
}
