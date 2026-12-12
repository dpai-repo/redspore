import * as THREE from "three";

export type EnemyKind = "sower" | "duster" | "skimmer" | "dart" | "interceptor" | "lure" | "mireling";

export const ENEMY_RADIUS: Record<EnemyKind, number> = {
  sower: 3.4, duster: 5.5, skimmer: 2.2, dart: 1.5, interceptor: 2.8, lure: 3.6, mireling: 3.0,
};

function std(color: string, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.08, flatShading: true, ...opts });
}
function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}
function cone(r: number, h: number, seg: number, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat);
  m.position.set(x, y, z);
  return m;
}

/** The player's craft: one underside thruster, nose cannon. Forward is -Z. */
export function makeWarden() {
  const g = new THREE.Group();
  const hullMat = std("#c8a24a");
  const darkMat = std("#4c4f55");
  const redMat = std("#b03a2a");
  g.add(box(1.7, 0.65, 3.4, hullMat));
  const nose = cone(0.62, 1.5, 4, redMat, 0, 0, -2.35);
  nose.rotation.x = -Math.PI / 2; nose.rotation.y = Math.PI / 4;
  g.add(nose);
  g.add(box(4.8, 0.16, 1.15, hullMat, 0, 0.08, 0.65)); // wings
  g.add(box(4.8, 0.18, 0.3, redMat, 0, 0.08, 1.15));
  g.add(box(0.16, 1.15, 1.05, redMat, 0, 0.62, 1.7)); // tail fin
  g.add(box(2.3, 0.14, 0.85, hullMat, 0, 0.1, 1.75));
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.52, 10, 8), std("#9fd8e8", { emissive: "#1b4a5c", roughness: 0.25 }));
  canopy.scale.set(0.85, 0.6, 1.35); canopy.position.set(0, 0.45, -0.75);
  g.add(canopy);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.5, 6), darkMat);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, -0.05, -3.1);
  g.add(barrel);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.72, 0.5, 10), darkMat);
  nozzle.position.set(0, -0.5, 0.2);
  g.add(nozzle);
  const flame = cone(0.5, 1.9, 8, new THREE.MeshBasicMaterial({ color: "#ffb340", transparent: true, opacity: 0.9 }), 0, -1.55, 0.2);
  flame.rotation.x = Math.PI; // tip downwards
  flame.visible = false;
  flame.name = "flame";
  g.add(flame);
  for (const sx of [-0.85, 0.85]) g.add(box(0.14, 0.14, 2.4, darkMat, sx, -0.72, 0.1)); // skids
  return g;
}

export function makeEnemy(kind: EnemyKind) {
  const g = new THREE.Group();
  switch (kind) {
    case "sower": {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), std("#7d8a3a"));
      bulb.scale.set(1.25, 0.85, 1.25);
      g.add(bulb);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 1.1, 8), std("#a44a30"));
      tank.position.y = 1.35; g.add(tank);
      const noz = cone(0.9, 1.3, 8, std("#5c4632"), 0, -1.5, 0);
      noz.rotation.x = Math.PI; g.add(noz);
      for (const sx of [-2.3, 2.3]) {
        const pod = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 6), std("#96502f"));
        pod.position.set(sx, -0.3, 0.4); g.add(pod);
      }
      break;
    }
    case "duster": {
      g.add(box(2.1, 1.3, 6.5, std("#6f7a44")));
      const nose = cone(1.0, 2.0, 6, std("#5c6636"), 0, 0, -4.1); nose.rotation.x = -Math.PI / 2; g.add(nose);
      g.add(box(11, 0.28, 2.1, std("#77804c"), 0, 0.25, 0.6));
      g.add(box(3.6, 0.22, 1.2, std("#77804c"), 0, 0.35, 3.1));
      g.add(box(0.18, 1.6, 1.1, std("#5c6636"), 0, 0.9, 3.1));
      for (const sx of [-3.4, -1.2, 1.2, 3.4]) {
        const bay = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), std("#b03a2a"));
        bay.position.set(sx, -0.85, 0.4); g.add(bay);
      }
      break;
    }
    case "skimmer": {
      const body = cone(0.75, 2.6, 6, std("#5f7f96"), 0, 0, 0);
      body.rotation.x = -Math.PI / 2; g.add(body);
      g.add(box(2.6, 0.14, 0.9, std("#4c6678"), 0, 0, 0.7));
      g.add(box(0.14, 0.85, 0.7, std("#4c6678"), 0, 0.45, 0.95));
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshBasicMaterial({ color: "#ff5340" }));
      eye.position.set(0, 0.15, -1.15); g.add(eye);
      break;
    }
    case "dart": {
      const body = cone(0.5, 2.8, 6, std("#c25a28"), 0, 0, 0);
      body.rotation.x = -Math.PI / 2; g.add(body);
      for (const s of [-1, 1]) {
        const fin = box(0.9, 0.1, 0.55, std("#8f3c18"), s * 0.45, 0, 1.0);
        fin.rotation.y = s * 0.5; g.add(fin);
      }
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffe08a" }));
      eye.position.set(0, 0.1, -1.3); g.add(eye);
      break;
    }
    case "interceptor": {
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.95, 3.6, 6), std("#7a5f9e"));
      hull.rotation.x = Math.PI / 2; g.add(hull);
      const nose = cone(0.46, 1.5, 6, std("#9b7ec4"), 0, 0, -2.5); nose.rotation.x = -Math.PI / 2; g.add(nose);
      for (const s of [-1, 1]) {
        const wing = box(2.4, 0.12, 1.1, std("#634d82"), s * 1.5, 0, 0.9);
        wing.rotation.y = -s * 0.45; g.add(wing);
      }
      g.add(box(0.14, 1.0, 0.8, std("#634d82"), 0, 0.55, 1.55));
      const shield = new THREE.Mesh(
        new THREE.SphereGeometry(2.3, 12, 9),
        new THREE.MeshBasicMaterial({ color: "#b18cff", wireframe: true, transparent: true, opacity: 0.22 })
      );
      shield.name = "shield";
      shield.visible = false;
      g.add(shield);
      break;
    }
    case "lure": {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.55, 8, 18), std("#8e2f4f"));
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      const core = new THREE.Mesh(new THREE.SphereGeometry(1.25, 10, 8), std("#d84a6a", { emissive: "#6e1030" }));
      g.add(core);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const prong = box(0.5, 2.4, 0.5, std("#5c2438"), Math.cos(a) * 2.7, -0.6, Math.sin(a) * 2.7);
        prong.rotation.z = Math.cos(a) * 0.3; prong.rotation.x = -Math.sin(a) * 0.3;
        g.add(prong);
      }
      break;
    }
    case "mireling": {
      const body = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 8), std("#3f8f7a"));
      body.scale.set(0.95, 0.85, 2.1);
      g.add(body);
      const fin = cone(0.7, 1.8, 4, std("#2f6e5c"), 0, 1.3, 0.4);
      fin.rotation.x = 0.35; g.add(fin);
      const tail = cone(0.9, 2.2, 6, std("#3f8f7a"), 0, 0.2, 3.8);
      tail.rotation.x = Math.PI / 2; g.add(tail);
      for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffe08a" }));
        eye.position.set(s * 0.85, 0.55, -2.4); g.add(eye);
      }
      break;
    }
  }
  return g;
}

/** Tint a craft magenta-brown (Blighted state). */
export function recolorBlighted(g: THREE.Group) {
  const target = new THREE.Color("#c43ac8");
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.material as THREE.MeshStandardMaterial | undefined;
    if (mat && mat.isMeshStandardMaterial) {
      mat.color.lerp(target, 0.55);
      mat.emissive?.set("#3a0a3d");
    }
  });
}

export function makeBlobShadow(radius: number) {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 20),
    new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.32, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}
