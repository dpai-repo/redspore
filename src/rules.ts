/**
 * Pure game rules — no DOM/Three dependencies, so they can be unit-tested
 * headlessly (see tests/). `main.ts` imports these; keep gameplay constants
 * that need balancing tests here or in `main.ts` configs.
 */

export const PRESETS = {
  original: { gravity: 1.0, hp: 1, bombs: true, landingTol: 0.055, label: "Original" },
  forgiving: { gravity: 0.85, hp: 3, bombs: false, landingTol: 0.11, label: "Forgiving" },
  training: { gravity: 0.65, hp: 3, bombs: true, landingTol: 0.16, label: "Training" },
} as const;
export type PresetKey = keyof typeof PRESETS;

export interface WaveComposition {
  sower: number; duster: number; skimmer: number; dart: number; interceptor: number; lure: number; total: number;
}

/** Enemy counts per wave (SPEC §8 starting shape; fighters from wave 3, lures rare from wave 6). */
export function waveComposition(wave: number): WaveComposition {
  const sower = 3 + Math.floor((wave - 1) * 0.7);
  const duster = wave >= 2 ? 1 + Math.floor((wave - 2) / 2) : 0;
  const skimmer = 1 + Math.floor((wave - 1) * 0.8);
  const dart = wave >= 2 ? Math.floor((wave - 1) * 0.7) : 0;
  const interceptor = wave >= 3 ? Math.floor((wave - 1) * 0.5) : 0;
  const lure = wave >= 5 ? Math.min(2, (wave % 3 === 0 ? 1 : 0) + Math.floor((wave - 5) / 6)) : 0;
  return { sower, duster, skimmer, dart, interceptor, lure, total: sower + duster + skimmer + dart + interceptor + lure };
}

/** Landing legality (SPEC §3.4): level enough, slow enough vertically and horizontally. */
export function canLand(pitchAbs: number, impactSpeed: number, horizSpeed: number, tol: number): boolean {
  return pitchAbs < tol && impactSpeed < 5.5 && horizSpeed < 5;
}

/**
 * Pad rearm accumulator: while landed on the pad, earns +1 munition per
 * full second (timer carries the remainder). Pure helper for testability.
 */
export function rearmGain(timer: number, dt: number): { gain: number; timer: number } {
  let t = timer + dt;
  let gain = 0;
  while (t >= 1) { gain++; t -= 1; }
  return { gain, timer: t };
}

/** Extra lives earned at/above the next score threshold (5,000 pts per life, SPEC §6.4). */
export function awardExtraLives(score: number, nextLifeAt: number): { livesGained: number; nextLifeAt: number } {
  let livesGained = 0;
  let next = nextLifeAt;
  while (score >= next) { livesGained++; next += 5000; }
  return { livesGained, nextLifeAt: next };
}
