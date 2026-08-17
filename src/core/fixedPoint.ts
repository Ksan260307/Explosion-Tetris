/**
 * 16.16 fixed-point helpers.
 *
 * Particle physics runs in fixed point so that motion is bit-identical across
 * machines, which keeps the rewind buffer consistent with what was rendered.
 */

export const FP_SHIFT = 16;
export const FP_ONE = 1 << FP_SHIFT;

export function floatToFp(value: number): number {
  return Math.floor(value * FP_ONE);
}

export function fpToFloat(value: number): number {
  return value / FP_ONE;
}

export function mulFp(a: number, b: number): number {
  return Math.floor((a * b) / FP_ONE);
}
