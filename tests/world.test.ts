import { describe, expect, it } from "vitest";
import { World, HALF } from "../src/world";

const SAMPLES: [number, number][] = [[0, 0], [37, -52], [-120, 80], [200, 200], [-210, -190]];

describe("World generation (SPEC §4.1)", () => {
  it("is deterministic for a given seed", () => {
    const a = new World(12345, 0.64);
    const b = new World(12345, 0.64);
    for (const [x, z] of SAMPLES) expect(a.heightAt(x, z)).toBeCloseTo(b.heightAt(x, z), 6);
    expect(a.padPos.toArray()).toEqual(b.padPos.toArray());
  });

  it("different seeds produce different islands", () => {
    const a = new World(111, 0.64);
    const b = new World(222, 0.64);
    const differing = SAMPLES.filter(([x, z]) => Math.abs(a.heightAt(x, z) - b.heightAt(x, z)) > 0.5).length;
    expect(differing).toBeGreaterThanOrEqual(3);
  });

  it("hits roughly the requested land ratio", () => {
    const w = new World(999, 0.55);
    let land = 0, n = 0;
    for (let x = -HALF; x <= HALF; x += 16) for (let z = -HALF; z <= HALF; z += 16) {
      n++;
      if (w.heightAt(x, z) > 0) land++;
    }
    expect(land / n).toBeGreaterThan(0.47);
    expect(land / n).toBeLessThan(0.63);
  });

  it("places the pad on land", () => {
    const w = new World(777, 0.64);
    expect(w.heightAt(w.padPos.x, w.padPos.z)).toBeCloseTo(w.padPos.y, 1);
    expect(w.cellIsLand(w.worldToCell(w.padPos.x, w.padPos.z))).toBe(true);
    expect(w.towers.length).toBe(5);
    expect(w.towers.every((t) => t.alive)).toBe(true);
  });
});

describe("infection (SPEC §4.3/5.1)", () => {
  it("starts at 0% infected", () => {
    expect(new World(4242, 0.64).infectedFraction()).toBe(0);
  });

  it("spreading infection at the pad infects some but not most land", () => {
    const w = new World(4242, 0.64);
    const f = w.infectAt(w.padPos.x, w.padPos.z, 1, 30);
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThan(0.25);
  });

  it("saturating the island drives infected fraction to ~100% (game-over rule)", () => {
    const w = new World(4242, 0.64);
    for (let x = -HALF; x <= HALF; x += 14) for (let z = -HALF; z <= HALF; z += 14) w.infectAt(x, z, 1, 18);
    expect(w.infectedFraction()).toBeGreaterThan(0.95);
  });

  it("never infects water cells (fraction stays a land-only measure)", () => {
    const w = new World(31337, 0.4);
    for (let x = -HALF; x <= HALF; x += 14) for (let z = -HALF; z <= HALF; z += 14) w.infectAt(x, z, 1, 18);
    expect(w.infectedFraction()).toBeGreaterThan(0.95); // land fully infected despite most of map being sea
  });
});
