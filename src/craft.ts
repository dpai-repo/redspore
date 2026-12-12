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

function hazardTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 32;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#e8641c";
  ctx.fillRect(0, 0, 128, 32);
  ctx.fillStyle = "#23272c";
  for (let x = -32; x < 160; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 32); ctx.lineTo(x + 16, 0); ctx.lineTo(x + 32, 0); ctx.lineTo(x + 16, 32);
    ctx.closePath(); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * The player's craft — a near-future earthly VTOL "Warden lifter":
 * blended fuselage, twin nacelle booms, chin cannon, sensor ball, and a
 * gimballed belly nozzle (the visual of the single-thruster mechanic).
 * Forward is -Z. userData: { nozzle, navL, navR, navT }.
 */
export function makeWarden() {
  const g = new THREE.Group();
  const topMat = std("#c9ced3");
  const gunMat = std("#4b545c");
  const orangeMat = std("#e8641c");
  const darkMat = std("#2c3136");

  // Blended fuselage + gunmetal belly.
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), topMat);
  body.scale.set(1.05, 0.62, 2.35);
  body.position.set(0, 0.05, 0.2);
  g.add(body);
  g.add(box(1.5, 0.5, 3.1, gunMat, 0, -0.42, 0.25));

  // Tapered nose + pitot probe.
  const nose = cone(0.58, 2.3, 10, topMat, 0, 0.02, -2.5);
  nose.rotation.x = -Math.PI / 2;
  g.add(nose);
  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.2, 6), darkMat);
  pitot.rotation.x = Math.PI / 2; pitot.position.set(0, 0.02, -4.05);
  g.add(pitot);

  // Canopy + sensor ball (offset, earthly asymmetric detail).
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.62, 12, 9), std("#7fd4e8", { emissive: "#14424f", roughness: 0.2 }));
  canopy.scale.set(0.9, 0.55, 1.5); canopy.position.set(0, 0.52, -0.85);
  g.add(canopy);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), darkMat);
  ball.position.set(0.58, -0.32, -1.75);
  g.add(ball);
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), new THREE.MeshBasicMaterial({ color: "#7ee0ff" }));
  lens.position.set(0.58, -0.32, -2.05);
  g.add(lens);

  // Chin cannon housing + barrel (fires along the nose axis).
  g.add(box(0.55, 0.42, 1.3, darkMat, 0, -0.42, -2.0));
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.7, 8), gunMat);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, -0.42, -3.35);
  g.add(barrel);

  // Twin nacelle booms with intake rings + pylon fairings.
  for (const s of [-1, 1]) {
    g.add(box(0.55, 0.6, 3.4, gunMat, s * 1.6, 0.1, 0.9));
    const intake = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.2, 10, 18), topMat);
    intake.position.set(s * 1.6, 0.1, -0.75);
    g.add(intake);
    const intakeDark = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), new THREE.MeshBasicMaterial({ color: "#14171a" }));
    intakeDark.position.set(s * 1.6, 0.1, -0.78);
    intakeDark.rotation.y = Math.PI; // face forward
    g.add(intakeDark);
    const rear = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.44, 0.85, 10), darkMat);
    rear.rotation.x = Math.PI / 2; rear.position.set(s * 1.6, 0.1, 2.75);
    g.add(rear);
    const pylon = box(1.0, 0.18, 1.5, topMat, s * 1.0, 0.3, 0.5);
    g.add(pylon);
    // Swept wing panel + orange tip + winglet.
    const wing = box(2.6, 0.14, 1.05, topMat, s * 2.45, 0.32, 0.55);
    wing.rotation.y = -s * 0.22;
    g.add(wing);
    const tip = box(0.75, 0.16, 0.92, orangeMat, s * 3.62, 0.34, 0.88);
    tip.rotation.y = -s * 0.22;
    g.add(tip);
    const winglet = box(0.12, 0.8, 0.72, orangeMat, s * 3.8, 0.68, 0.98);
    winglet.rotation.z = -s * 0.22;
    g.add(winglet);
    // V-tail fin on each boom.
    const fin = box(0.14, 1.15, 1.0, gunMat, s * 1.6, 0.72, 2.35);
    fin.rotation.z = -s * 0.45;
    g.add(fin);
  }

  // Tailplane + centre fin.
  g.add(box(1.9, 0.12, 0.7, topMat, 0, 0.55, 2.55));
  g.add(box(0.14, 1.0, 0.9, orangeMat, 0, 0.72, 2.4));

  // Gimballed belly nozzle: pivots with pitch; flame is its child (tip down).
  const nozzle = new THREE.Group();
  nozzle.position.set(0, -0.6, 0.35);
  nozzle.name = "nozzle";
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.8, 0.55, 12), gunMat);
  housing.position.y = -0.25;
  nozzle.add(housing);
  const hazard = new THREE.Mesh(
    new THREE.CylinderGeometry(0.82, 0.88, 0.34, 12),
    new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.8 })
  );
  hazard.position.y = -0.62;
  nozzle.add(hazard);
  const flame = cone(0.52, 2.0, 10, new THREE.MeshBasicMaterial({ color: "#ffb340", transparent: true, opacity: 0.9 }), 0, -1.85, 0);
  flame.rotation.x = Math.PI; // tip downwards, away from the craft
  flame.visible = false;
  flame.name = "flame";
  nozzle.add(flame);
  g.add(nozzle);
  g.userData.nozzle = nozzle;

  // Skid gear with struts.
  for (const s of [-1, 1]) {
    for (const dz of [-0.7, 0.9]) {
      const strut = box(0.14, 0.85, 0.14, gunMat, s * 0.85, -0.85, dz + 0.15);
      strut.rotation.z = s * 0.5;
      g.add(strut);
    }
    g.add(box(0.16, 0.16, 2.9, darkMat, s * 1.05, -1.18, 0.15));
  }

  // Navigation lights (blinked in syncPlayerMesh).
  const mkLight = (color: string, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  g.userData.navL = mkLight("#ff3b30", -3.85, 0.72, 0.98);
  g.userData.navR = mkLight("#35e065", 3.85, 0.72, 0.98);
  g.userData.navT = mkLight("#ffffff", 0, 1.28, 2.45);

  g.scale.setScalar(1.12);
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
