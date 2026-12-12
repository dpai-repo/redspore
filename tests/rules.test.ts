import { describe, expect, it } from "vitest";
import { PRESETS, awardExtraLives, canLand, rearmGain, waveComposition } from "../src/rules";
import { mulberry32 } from "../src/util";

describe("canLand (SPEC §3.4)", () => {
  const tol = PRESETS.forgiving.landingTol;
  it("accepts a gentle, level touchdown", () => {
    expect(canLand(0, 3, 2, tol)).toBe(true);
  });
  it("rejects coming down tilted, fast down, or fast sideways", () => {
    expect(canLand(tol + 0.01, 1, 1, tol)).toBe(false);
    expect(canLand(0, 5.5, 1, tol)).toBe(false);
    expect(canLand(0, 1, 5, tol)).toBe(false);
  });
  it("Original preset has the tightest level tolerance", () => {
    expect(PRESETS.original.landingTol).toBeLessThan(PRESETS.forgiving.landingTol);
    expect(PRESETS.forgiving.landingTol).toBeLessThan(PRESETS.training.landingTol);
  });
});

describe("waveComposition (SPEC §8)", () => {
  it("wave 1 is sowers + one skimmer only (teaching wave)", () => {
    const w = waveComposition(1);
    expect(w.sower).toBe(3);
    expect(w.skimmer).toBe(1);
    expect(w.duster).toBe(0);
    expect(w.interceptor).toBe(0);
    expect(w.lure).toBe(0);
    expect(w.total).toBe(4);
  });
  it("introduces dusters from wave 2 and interceptors from wave 3", () => {
    expect(waveComposition(2).duster).toBeGreaterThan(0);
    expect(waveComposition(2).interceptor).toBe(0);
    expect(waveComposition(3).interceptor).toBeGreaterThan(0);
  });
  it("lures are rare and late (none before wave 6, at most ~1 per few waves)", () => {
    expect(waveComposition(5).lure).toBe(0);
    expect(waveComposition(6).lure).toBeGreaterThanOrEqual(1);
    for (let w = 6; w <= 20; w++) expect(waveComposition(w).lure).toBeLessThanOrEqual(2);
  });
  it("sower counts never decrease as waves progress", () => {
    let prev = 0;
    for (let w = 1; w <= 20; w++) {
      const s = waveComposition(w).sower;
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
});

describe("rearmGain (pad rearm, +1 munition per second on pad)", () => {
  it("accumulates fractional seconds without granting", () => {
    expect(rearmGain(0, 0.5)).toEqual({ gain: 0, timer: 0.5 });
    expect(rearmGain(0.4, 0.4)).toEqual({ gain: 0, timer: 0.8 });
  });
  it("grants one per full second and keeps the remainder", () => {
    expect(rearmGain(0.9, 0.2).gain).toBe(1);
    expect(rearmGain(0.9, 0.2).timer).toBeCloseTo(0.1, 9);
    expect(rearmGain(0, 2.3).gain).toBe(2);
    expect(rearmGain(0, 2.3).timer).toBeCloseTo(0.3, 9);
  });
});

describe("awardExtraLives (SPEC §6.4)", () => {
  it("awards nothing below the threshold", () => {
    expect(awardExtraLives(4999, 5000)).toEqual({ livesGained: 0, nextLifeAt: 5000 });
  });
  it("awards one life per 5,000 points, including multiples", () => {
    expect(awardExtraLives(5000, 5000)).toEqual({ livesGained: 1, nextLifeAt: 10000 });
    expect(awardExtraLives(12345, 5000)).toEqual({ livesGained: 2, nextLifeAt: 15000 });
  });
});

describe("mulberry32 (seeded RNG)", () => {
  it("is deterministic for a given seed", () => {
    const a = mulberry32(42), b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  it("differs across seeds and stays in [0,1)", () => {
    const a = mulberry32(1), b = mulberry32(2);
    expect(a()).not.toBe(b());
    const c = mulberry32(7);
    for (let i = 0; i < 100; i++) { const v = c(); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
});
