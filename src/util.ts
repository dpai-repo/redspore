/** Small deterministic helpers shared across the game. */

/** Mulberry32 seeded PRNG — deterministic per seed. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Rng = () => number;

/** Independent RNG stream derived from a master seed + tag (stable across refactors of other systems). */
export function streamRng(masterSeed: number, tag: number): Rng {
  return mulberry32((masterSeed ^ Math.imul(tag + 1, 0x9e3779b1)) >>> 0);
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const TAU = Math.PI * 2;

/** Shortest signed angle difference a-b in [-PI, PI]. */
export function angleDelta(a: number, b: number) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-GB");
}
