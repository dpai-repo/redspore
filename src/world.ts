import * as THREE from "three";
import { clamp, lerp, mulberry32, smoothstep, streamRng, type Rng } from "./util";

export const WORLD_SIZE = 512;
export const HALF = WORLD_SIZE / 2;
export const INF_N = 64; // infection grid resolution
const SEG = 96; // terrain cells per side
const CELL = WORLD_SIZE / INF_N; // 8 m infection cells

export interface Tower {
  pos: THREE.Vector3;
  alive: boolean;
  head: THREE.Group;
  radius: number;
}
export interface SceneryRec {
  pos: THREE.Vector3;
  mutated: boolean;
  index: number;
}

interface FaceRec {
  cx: number; cz: number;
  base: THREE.Color;
  cell: number; // infection index
  vertStart: number;
}

const FIELD_PALETTE = ["#5da24a", "#7ab54f", "#4c8f43", "#93bd5a", "#b3a05f", "#6d9a45", "#5f9e5f", "#a8a558", "#87a24e", "#c2a878"]
  .map((c) => new THREE.Color(c));
const BROWN = new THREE.Color("#96602f");
const RED = new THREE.Color("#b02a1c");
const SAND = new THREE.Color("#cbb37e");
const ROCK = new THREE.Color("#8b8578");
const SEABED = new THREE.Color("#3d7f7a");

export class World {
  group = new THREE.Group();
  padPos = new THREE.Vector3();
  padRadius = 7;
  towers: Tower[] = [];
  trees: SceneryRec[] = [];
  houses: SceneryRec[] = [];
  infection = new Float32Array(INF_N * INF_N);
  landRatio: number;
  seed: number;

  private heights = new Float32Array((SEG + 1) * (SEG + 1));
  private faces: FaceRec[] = [];
  private facesByCell: number[][] = Array.from({ length: INF_N * INF_N }, () => []);
  private cellLand = new Uint8Array(INF_N * INF_N);
  private terrainGeo: THREE.BufferGeometry;
  private terrainColors!: Float32Array;
  private foliage!: THREE.InstancedMesh;
  private houseBody!: THREE.InstancedMesh;
  private treeBaseColors: THREE.Color[] = [];
  private water: THREE.Mesh;
  private beaconMat!: THREE.MeshBasicMaterial;
  private elapsed = 0;

  constructor(seed: number, landRatio: number) {
    this.seed = seed;
    this.landRatio = landRatio;
    const rng = streamRng(seed, 11);

    // --- Heightmap: sum of pseudorandom sine waves (Braben's method), biased to hit landRatio.
    const octaves = Array.from({ length: 6 }, (_, i) => ({
      amp: [11, 7.5, 5, 3.6, 2.4, 1.4][i],
      len: [280, 180, 115, 72, 46, 30][i],
      theta: rng() * Math.PI * 2,
      phase: rng() * Math.PI * 2,
    }));
    const raw = (x: number, z: number) => {
      let h = 0;
      for (const o of octaves) {
        const k = (2 * Math.PI) / o.len;
        h += o.amp * Math.sin(k * (x * Math.cos(o.theta) + z * Math.sin(o.theta)) + o.phase);
      }
      const r = Math.sqrt((x / HALF) ** 2 + (z / HALF) ** 2);
      h += 7 - 30 * smoothstep(0.52, 1.08, r);
      h *= 0.35 + 0.65 * (1 - smoothstep(0.75, 1.15, r));
      return h;
    };
    const samples: number[] = [];
    for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) samples.push(raw(-HALF + (i / SEG) * WORLD_SIZE, -HALF + (j / SEG) * WORLD_SIZE));
    const sorted = [...samples].sort((a, b) => a - b);
    const bias = -sorted[Math.min(sorted.length - 1, Math.floor((1 - landRatio) * sorted.length))];
    for (let k = 0; k < samples.length; k++) this.heights[k] = samples[k] + bias;

    // --- Launch pad site: first good land near the middle, flattened.
    let px = 0, pz = 0, found = false;
    outer: for (let ring = 0; ring < 40; ring++) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2 + ring;
        const d = ring * 6;
        const x = Math.cos(ang) * d, z = Math.sin(ang) * d;
        if (this.heightAt(x, z) > 1.6) { px = x; pz = z; found = true; break outer; }
      }
    }
    if (!found) { px = 0; pz = 0; }
    const padH = this.heightAt(px, pz);
    this.padPos.set(px, padH, pz);
    for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
      const x = -HALF + (i / SEG) * WORLD_SIZE, z = -HALF + (j / SEG) * WORLD_SIZE;
      const d = Math.hypot(x - px, z - pz);
      if (d < 22) {
        const idx = j * (SEG + 1) + i;
        this.heights[idx] = lerp(this.heights[idx], padH, smoothstep(22, 9, d));
      }
    }

    // Land mask per infection cell (by centre height).
    for (let cz = 0; cz < INF_N; cz++) for (let cx = 0; cx < INF_N; cx++) {
      const x = -HALF + (cx + 0.5) * CELL, z = -HALF + (cz + 0.5) * CELL;
      this.cellLand[cz * INF_N + cx] = this.heightAt(x, z) > 0.2 ? 1 : 0;
    }

    this.terrainGeo = this.buildTerrain(rng);
    const terrain = new THREE.Mesh(this.terrainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
    terrain.frustumCulled = false;
    this.group.add(terrain);

    // Water.
    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_SIZE * 1.4, WORLD_SIZE * 1.4),
      new THREE.MeshStandardMaterial({ color: "#2f83b8", transparent: true, opacity: 0.78, roughness: 0.35, metalness: 0.1 })
    );
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = 0;
    this.group.add(this.water);

    this.buildPad();
    this.buildScenery(streamRng(seed, 23));
    this.buildTowers(streamRng(seed, 37));
    this.refreshAllFaceColors();
  }

  // ---------- heights ----------
  heightAt(x: number, z: number): number {
    const gx = clamp((x + HALF) / WORLD_SIZE, 0, 1) * SEG;
    const gz = clamp((z + HALF) / WORLD_SIZE, 0, 1) * SEG;
    const i0 = Math.floor(gx), j0 = Math.floor(gz);
    const i1 = Math.min(SEG, i0 + 1), j1 = Math.min(SEG, j0 + 1);
    const fx = gx - i0, fz = gz - j0;
    const h = (i: number, j: number) => this.heights[j * (SEG + 1) + i];
    return lerp(lerp(h(i0, j0), h(i1, j0), fx), lerp(h(i0, j1), h(i1, j1), fx), fz);
  }
  slopeAt(x: number, z: number): number {
    const e = 3;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }

  // ---------- terrain mesh (non-indexed, per-face patchwork colours) ----------
  private buildTerrain(rng: Rng): THREE.BufferGeometry {
    const pos: number[] = [];
    const col: number[] = [];
    const vert = (i: number, j: number) => {
      const x = -HALF + (i / SEG) * WORLD_SIZE, z = -HALF + (j / SEG) * WORLD_SIZE;
      return [x, this.heights[j * (SEG + 1) + i], z] as const;
    };
    // Patchwork field blocks (32 m) with seeded tints.
    const blockTint = new Map<string, THREE.Color>();
    const blockColor = (bx: number, bz: number) => {
      const key = bx + "," + bz;
      let c = blockTint.get(key);
      if (!c) {
        c = FIELD_PALETTE[Math.floor(rng() * FIELD_PALETTE.length)].clone();
        const j = 0.82 + rng() * 0.36;
        c.multiplyScalar(j);
        blockTint.set(key, c);
      }
      return c;
    };
    const tmp = new THREE.Color();
    for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
      const a = vert(i, j), b = vert(i + 1, j), c = vert(i + 1, j + 1), d = vert(i, j + 1);
      // Wound counter-clockwise seen from above (+Y) so faces are front-facing from the sky.
      const tris = [[a, d, b], [b, d, c]] as const;
      const cx = (a[0] + b[0] + c[0] + d[0]) / 4, cz = (a[2] + b[2] + c[2] + d[2]) / 4;
      const avgH = (a[1] + b[1] + c[1] + d[1]) / 4;
      const slope = this.slopeAt(cx, cz);
      const base = blockColor(Math.floor((cx + HALF) / 32), Math.floor((cz + HALF) / 32));
      tmp.copy(base);
      if (avgH < 0.65) tmp.lerp(SAND, smoothstep(0.65, 0.1, avgH) * 0.85);
      if (avgH < -0.5) tmp.lerp(SEABED, smoothstep(-0.5, -4, avgH) * 0.8);
      if (slope > 0.55) tmp.lerp(ROCK, Math.min(0.75, (slope - 0.55) * 1.1));
      const ci = this.worldToCell(cx, cz);
      for (const tri of tris) {
        const vertStart = pos.length / 3;
        for (const v of tri) { pos.push(v[0], v[1], v[2]); col.push(tmp.r, tmp.g, tmp.b); }
        const faceIdx = this.faces.length;
        this.faces.push({ cx, cz, base: tmp.clone(), cell: ci, vertStart });
        this.facesByCell[ci].push(faceIdx);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    this.terrainColors = new Float32Array(col);
    geo.setAttribute("color", new THREE.BufferAttribute(this.terrainColors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private faceColor(face: FaceRec, out: THREE.Color) {
    out.copy(face.base);
    const f = this.infection[face.cell];
    if (f > 0.02) {
      out.lerp(BROWN, Math.min(1, f * 2.4) * 0.72);
      out.lerp(RED, smoothstep(0.22, 0.8, f) * 0.88);
    }
    return out;
  }
  private paintFace(idx: number, c: THREE.Color) {
    const f = this.faces[idx];
    for (let v = 0; v < 3; v++) {
      const o = (f.vertStart + v) * 3;
      this.terrainColors[o] = c.r; this.terrainColors[o + 1] = c.g; this.terrainColors[o + 2] = c.b;
    }
  }
  refreshAllFaceColors() {
    const c = new THREE.Color();
    for (let i = 0; i < this.faces.length; i++) this.paintFace(i, this.faceColor(this.faces[i], c));
    (this.terrainGeo.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
  }
  private refreshCells(cells: Set<number>) {
    if (!cells.size) return;
    const c = new THREE.Color();
    for (const cell of cells) for (const fi of this.facesByCell[cell]) this.paintFace(fi, this.faceColor(this.faces[fi], c));
    (this.terrainGeo.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
  }

  worldToCell(x: number, z: number): number {
    const cx = clamp(Math.floor((x + HALF) / CELL), 0, INF_N - 1);
    const cz = clamp(Math.floor((z + HALF) / CELL), 0, INF_N - 1);
    return cz * INF_N + cx;
  }
  cellCenter(cell: number): [number, number] {
    const cx = cell % INF_N, cz = Math.floor(cell / INF_N);
    return [-HALF + (cx + 0.5) * CELL, -HALF + (cz + 0.5) * CELL];
  }
  cellInfectionAt(x: number, z: number): number {
    return this.infection[this.worldToCell(x, z)];
  }
  cellIsLand(cell: number): boolean { return this.cellLand[cell] === 1; }

  /** Add infection around a point. Returns infected-land fraction afterwards. */
  infectAt(x: number, z: number, amount: number, radiusM: number): number {
    const rCells = Math.max(0.6, radiusM / CELL);
    const ccx = (x + HALF) / CELL - 0.5, ccz = (z + HALF) / CELL - 0.5;
    const changed = new Set<number>();
    const x0 = Math.max(0, Math.floor(ccx - rCells)), x1 = Math.min(INF_N - 1, Math.ceil(ccx + rCells));
    const z0 = Math.max(0, Math.floor(ccz - rCells)), z1 = Math.min(INF_N - 1, Math.ceil(ccz + rCells));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const idx = cz * INF_N + cx;
      if (!this.cellLand[idx]) continue;
      const d = Math.hypot(cx - ccx, cz - ccz) / rCells;
      if (d > 1) continue;
      const fall = 0.5 + 0.5 * Math.cos(d * Math.PI);
      const nv = clamp(this.infection[idx] + amount * fall, 0, 1);
      if (nv !== this.infection[idx]) { this.infection[idx] = nv; changed.add(idx); }
    }
    this.refreshCells(changed);
    return this.infectedFraction();
  }

  infectedFraction(): number {
    let land = 0, infected = 0;
    for (let i = 0; i < this.infection.length; i++) {
      if (!this.cellLand[i]) continue;
      land++;
      if (this.infection[i] > 0.45) infected++;
    }
    return land ? infected / land : 0;
  }

  // ---------- scenery ----------
  private buildPad() {
    const g = new THREE.Group();
    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(this.padRadius, this.padRadius + 0.6, 0.6, 28),
      new THREE.MeshStandardMaterial({ color: "#4a5058", roughness: 0.9 })
    );
    deck.position.copy(this.padPos).y += 0.3;
    g.add(deck);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(this.padRadius - 0.4, 0.18, 8, 36),
      new THREE.MeshBasicMaterial({ color: "#ffb340" })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(this.padPos).y += 0.62;
    g.add(ring);
    const lightGeo = new THREE.SphereGeometry(0.28, 8, 6);
    const lightMat = new THREE.MeshBasicMaterial({ color: "#ffe08a" });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(lightGeo, lightMat);
      s.position.set(this.padPos.x + Math.cos(a) * (this.padRadius + 0.8), this.padPos.y + 0.5, this.padPos.z + Math.sin(a) * (this.padRadius + 0.8));
      g.add(s);
    }
    this.beaconMat = new THREE.MeshBasicMaterial({ color: "#7ee0ff", transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide });
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 0.9, 70, 10, 1, true),
      this.beaconMat
    );
    beacon.position.set(this.padPos.x, this.padPos.y + 35, this.padPos.z);
    g.add(beacon);
    this.group.add(g);
  }

  private onGoodLand(x: number, z: number, minH = 1): boolean {
    if (Math.hypot(x - this.padPos.x, z - this.padPos.z) < 26) return false;
    const h = this.heightAt(x, z);
    return h > minH && this.slopeAt(x, z) < 0.55;
  }

  private buildScenery(rng: Rng) {
    const dummy = new THREE.Object3D();
    // Trees (instanced trunk + foliage).
    const treePos: { x: number; z: number; s: number; rot: number }[] = [];
    let attempts = 0;
    while (treePos.length < 260 && attempts++ < 3000) {
      const x = (rng() * 2 - 1) * (HALF - 12), z = (rng() * 2 - 1) * (HALF - 12);
      if (!this.onGoodLand(x, z)) continue;
      treePos.push({ x, z, s: 0.8 + rng() * 0.8, rot: rng() * Math.PI * 2 });
    }
    this.foliage = new THREE.InstancedMesh(
      new THREE.ConeGeometry(1.6, 3.4, 6).translate(0, 3.1, 0),
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }),
      Math.max(1, treePos.length)
    );
    const trunkMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.13, 0.22, 1.7, 5).translate(0, 0.85, 0),
      new THREE.MeshStandardMaterial({ color: "#6e4a2f", roughness: 1 }),
      Math.max(1, treePos.length)
    );
    const greens = ["#2f7a33", "#3c8a3a", "#27682e", "#4c9a44"].map((c) => new THREE.Color(c));
    treePos.forEach((t, i) => {
      const y = this.heightAt(t.x, t.z);
      dummy.position.set(t.x, y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      this.foliage.setMatrixAt(i, dummy.matrix);
      trunkMesh.setMatrixAt(i, dummy.matrix);
      const c = greens[Math.floor(rng() * greens.length)].clone();
      this.treeBaseColors.push(c);
      this.foliage.setColorAt(i, c);
      this.trees.push({ pos: new THREE.Vector3(t.x, y, t.z), mutated: false, index: i });
    });
    this.group.add(trunkMesh, this.foliage);

    // Houses in clusters (instanced body + pyramid roofs).
    const houseSpots: { x: number; z: number; rot: number }[] = [];
    let clusters = 0; attempts = 0;
    while (clusters < 9 && attempts++ < 300) {
      const cx = (rng() * 2 - 1) * (HALF - 60), cz = (rng() * 2 - 1) * (HALF - 60);
      if (!this.onGoodLand(cx, cz, 1.2)) continue;
      clusters++;
      const n = 3 + Math.floor(rng() * 4);
      for (let i = 0; i < n; i++) {
        const x = cx + (rng() * 2 - 1) * 16, z = cz + (rng() * 2 - 1) * 16;
        if (this.onGoodLand(x, z, 1)) houseSpots.push({ x, z, rot: rng() * Math.PI });
      }
    }
    this.houseBody = new THREE.InstancedMesh(
      new THREE.BoxGeometry(4.2, 2.7, 3.6).translate(0, 1.35, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
      Math.max(1, houseSpots.length)
    );
    const roofs = new THREE.InstancedMesh(
      new THREE.ConeGeometry(3.5, 1.9, 4).translate(0, 3.6, 0),
      new THREE.MeshStandardMaterial({ color: "#8a4a34", roughness: 1, flatShading: true }),
      Math.max(1, houseSpots.length)
    );
    const walls = ["#d8cfc0", "#c9b8a3", "#b98d72", "#e3ddcf"].map((c) => new THREE.Color(c));
    houseSpots.forEach((p, i) => {
      const y = this.heightAt(p.x, p.z);
      dummy.position.set(p.x, y, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.setScalar(0.9 + rng() * 0.35);
      dummy.updateMatrix();
      this.houseBody.setMatrixAt(i, dummy.matrix);
      roofs.setMatrixAt(i, dummy.matrix);
      this.houseBody.setColorAt(i, walls[Math.floor(rng() * walls.length)]);
      this.houses.push({ pos: new THREE.Vector3(p.x, y, p.z), mutated: false, index: i });
    });
    this.group.add(this.houseBody, roofs);
  }

  private buildTowers(rng: Rng) {
    const spots: [number, number][] = [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55], [0, -0.28]];
    const poleMat = new THREE.MeshStandardMaterial({ color: "#9aa4ae", roughness: 0.7, metalness: 0.35 });
    const tipMat = new THREE.MeshBasicMaterial({ color: "#ff5a4e" });
    for (const [fx, fz] of spots) {
      let x = fx * HALF, z = fz * HALF;
      // Nudge toward centre until on land.
      for (let k = 0; k < 30 && this.heightAt(x, z) < 0.8; k++) { x *= 0.9; z *= 0.9; }
      const y = this.heightAt(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 8, 8).translate(0, 4, 0), poleMat);
      g.add(pole);
      const head = new THREE.Group();
      head.position.y = 8.2;
      const dish = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.1, 10, 1, true), poleMat);
      dish.rotation.x = Math.PI / 2.6;
      dish.position.z = 0.8;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.25, 0.25), poleMat);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), tipMat);
      tip.position.y = 0.7;
      head.add(dish, bar, tip);
      g.add(head);
      g.rotation.y = rng() * Math.PI * 2;
      this.group.add(g);
      this.towers.push({ pos: new THREE.Vector3(x, y + 8, z), alive: true, head, radius: 162 });
    }
  }

  radarCovered(x: number, z: number): boolean {
    for (const t of this.towers) {
      if (!t.alive) continue;
      const dx = x - t.pos.x, dz = z - t.pos.z;
      if (dx * dx + dz * dz < t.radius * t.radius) return true;
    }
    return false;
  }

  /** Mutate trees/houses sitting in heavily infected cells. Returns newly mutated count. */
  updateMutations(): number {
    let n = 0;
    const c = new THREE.Color();
    for (const t of this.trees) {
      if (t.mutated) continue;
      if (this.cellInfectionAt(t.pos.x, t.pos.z) > 0.5) {
        t.mutated = true; n++;
        c.copy(this.treeBaseColors[t.index]).lerp(new THREE.Color("#b03ab8"), 0.75).multiplyScalar(0.75);
        this.foliage.setColorAt(t.index, c);
      }
    }
    if (n) {
      if (this.foliage.instanceColor) this.foliage.instanceColor.needsUpdate = true;
      for (const h of this.houses) {
        if (!h.mutated && this.cellInfectionAt(h.pos.x, h.pos.z) > 0.5) {
          h.mutated = true;
          this.houseBody.getColorAt(h.index, c);
          c.lerp(new THREE.Color("#7a2d20"), 0.6).multiplyScalar(0.8);
          this.houseBody.setColorAt(h.index, c);
        }
      }
      if (this.houseBody.instanceColor) this.houseBody.instanceColor.needsUpdate = true;
    }
    return n;
  }

  mutatedTreeNear(x: number, z: number, radius: number): SceneryRec | null {
    let best: SceneryRec | null = null, bd = radius;
    for (const t of this.trees) {
      if (!t.mutated) continue;
      const d = Math.hypot(t.pos.x - x, t.pos.z - z);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  update(dt: number) {
    this.elapsed += dt;
    for (const t of this.towers) if (t.alive) t.head.rotation.y += dt * 1.4;
    this.water.position.y = Math.sin(this.elapsed * 0.5) * 0.07;
    if (this.beaconMat) this.beaconMat.opacity = 0.1 + 0.05 * Math.sin(this.elapsed * 2.2);
  }

  dispose() {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
      const inst = o as THREE.InstancedMesh;
      if (typeof inst.dispose === "function") inst.dispose();
    });
    this.group.clear();
  }
}

export { mulberry32 };
