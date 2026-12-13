import * as THREE from "three";
import "./style.css";
import { World, WORLD_SIZE, HALF } from "./world";
import { makeWarden, makeEnemy, makeBlobShadow, recolorBlighted, ENEMY_RADIUS, type EnemyKind } from "./craft";
import { SynthAudio } from "./audio";
import { clamp, lerp, angleDelta, fmtInt } from "./util";
import { PRESETS, waveComposition, canLand, awardExtraLives, rearmGain, type PresetKey } from "./rules";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------- settings ----------------
interface Binds { missile: string; pulse: string; zoom: string; pause: string }
interface Settings {
  preset: PresetKey;
  sensitivity: number; invertY: boolean; retro: boolean; autoLevel: boolean;
  volume: number; trained: boolean; binds: Binds;
}
const DEFAULT_SETTINGS: Settings = {
  preset: "forgiving", sensitivity: 1, invertY: false, retro: true, autoLevel: false,
  volume: 0.8, trained: false,
  binds: { missile: "ShiftLeft", pulse: "Space", zoom: "Tab", pause: "KeyP" },
};
function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem("redspore.settings.v1");
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw), binds: { ...DEFAULT_SETTINGS.binds, ...(JSON.parse(raw).binds ?? {}) } };
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}
const settings = loadSettings();
function saveSettings() { try { localStorage.setItem("redspore.settings.v1", JSON.stringify(settings)); } catch { /* ignore */ } }

const SCORE_VALUE: Record<EnemyKind, number> = {
  sower: 100, duster: 250, skimmer: 50, dart: 75, interceptor: 150, lure: 400, mireling: 500,
};
const MAX_TILT = 1.12; // rad (~64°)
const CEILING_AGL = 95;
const GRAVITY = 12.5;
const THRUST = 27;

interface Enemy {
  kind: EnemyKind; group: THREE.Group; blob: THREE.Mesh; beam?: THREE.Mesh;
  vel: THREE.Vector3; heading: number; hp: number; blighted: boolean;
  fireT: number; emitT: number; thinkT: number; waypoint: THREE.Vector3;
  phase: number; speed: number; shieldUp: boolean; score: number; required: boolean;
  surfaceT: number; submerged: boolean;
}
interface Bullet { mesh: THREE.Mesh; vel: THREE.Vector3; life: number; fromPlayer: boolean; active: boolean }
interface Missile { group: THREE.Group; vel: THREE.Vector3; life: number; target: Enemy | null; active: boolean }
interface Canister { group: THREE.Group; vel: THREE.Vector3; life: number }
interface Particle { active: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; maxLife: number; grav: number; drag: number; r: number; g: number; b: number; kind: "generic" | "virus" }
interface BurstFx { mesh: THREE.Mesh; t: number; dur: number }

type GameState = "title" | "playing" | "paused" | "tally" | "gameover";

class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  audio = new SynthAudio();
  world: World;
  state: GameState = "title";

  // player
  playerMesh = makeWarden();
  playerBlob = makeBlobShadow(3);
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0; pitch = 0; // pitch>0 = nose down
  stickX = 0; stickY = 0;
  fuel = 100; hp = 3; invulnT = 0;
  grounded = true; onPad = false; dead = false; deadT = 0;
  flame: THREE.Object3D | null = null;

  // run state
  score = 0; lives = 4; missiles = 3; bombs = 2; nextLifeAt = 5000;
  wave = 1; islandIndex = 0; landRatio = 0.68;
  shotsTotal = 0; hitsTotal = 0; killsTotal = 0;
  waveShots = 0; waveHits = 0; waveKills = 0;
  waveTime = 0; spawnQueue: EnemyKind[] = []; spawnT = 0; waveActive = false;
  waveGravity = 1;

  // input
  keys = new Set<string>();
  mouseThrust = false; mouseFire = false;
  fireCd = 0; missileCd = 0;
  seekerRearmT = 0; pulseRearmT = 0;
  locked = false;

  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  missilesPool: Missile[] = [];
  canisters: Canister[] = [];
  bursts: BurstFx[] = [];
  particles: Particle[] = [];
  particlePts!: THREE.Points;
  pGeo!: THREE.BufferGeometry;
  pPos: Float32Array; pCol: Float32Array;
  pCursor = 0;

  // timers / ui
  messageT = 0; radarT = 0; mutationT = 0; infectCheckT = 0;
  radarZoom = false; lastSplashSnd = 0; lastEnemySnd = 0; lastWarnT = 0;
  suppressLockPause = false;
  camPos = new THREE.Vector3(0, 30, 40);
  elapsed = 0;
  // Adaptive quality (SPEC §9.5): pixel ratio steps down, then particle scale.
  basePixelCap = Math.min(window.devicePixelRatio || 1, 2);
  pixelRatioCap = this.basePixelCap;
  particleScale = 1;
  fpsEma = 16;
  adaptT = 2;
  attractWp = 0;
  // Attract-mode AI pilot (see setupDemo/updateAttract/demoSteer).
  demoActive = false;
  demoState: "takeoff" | "engage" | "recover" | "return" | "land" | "parked" = "takeoff";
  demoPrevState: "takeoff" | "engage" | "recover" | "return" | "land" | "parked" = "engage";
  demoT = 0;
  demoElapsed = 0;
  demoSortieT = 0;
  demoLandings = 0;
  demoMissileCd = 0;
  demoRespawnT = 0;
  demoPoint = new THREE.Vector3();
  stars!: THREE.Points;
  clock = new THREE.Clock();
  private rebinding: keyof Binds | null = null;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = false;
    $("app").appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 2200);
    this.scene.background = new THREE.Color("#86b8de");
    this.scene.fog = new THREE.Fog(new THREE.Color("#a9cbe6"), 170, 640);

    const hemi = new THREE.HemisphereLight(new THREE.Color("#cfe4ff"), new THREE.Color("#5d7d4b"), 0.95);
    const sun = new THREE.DirectionalLight(new THREE.Color("#fff2d8"), 1.6);
    sun.position.set(90, 160, 50);
    this.scene.add(hemi, sun);

    // Starfield revealed at altitude (as in the original).
    {
      const n = 420, arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 0.95);
        const r = 900;
        arr[i * 3] = r * Math.sin(ph) * Math.cos(th);
        arr[i * 3 + 1] = r * Math.cos(ph) + 120;
        arr[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
      this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: "#ffffff", size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0 }));
      this.scene.add(this.stars);
    }

    // Particle pool (Points).
    const CAP = 2400;
    this.pPos = new Float32Array(CAP * 3);
    this.pCol = new Float32Array(CAP * 3);
    for (let i = 0; i < CAP; i++) { this.pPos[i * 3 + 1] = -999; this.particles.push({ active: false, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, grav: 0, drag: 0, r: 1, g: 1, b: 1, kind: "generic" }); }
    this.pGeo = new THREE.BufferGeometry();
    this.pGeo.setAttribute("position", new THREE.BufferAttribute(this.pPos, 3));
    this.pGeo.setAttribute("color", new THREE.BufferAttribute(this.pCol, 3));
    this.particlePts = new THREE.Points(this.pGeo, new THREE.PointsMaterial({ size: 1.0, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
    this.particlePts.frustumCulled = false;
    this.scene.add(this.particlePts);

    // Bullet + missile pools.
    const bulletGeo = new THREE.BoxGeometry(0.22, 0.22, 2.6);
    for (let i = 0; i < 90; i++) {
      const mesh = new THREE.Mesh(bulletGeo, new THREE.MeshBasicMaterial({ color: "#ffd75e" }));
      mesh.visible = false; this.scene.add(mesh);
      this.bullets.push({ mesh, vel: new THREE.Vector3(), life: 0, fromPlayer: true, active: false });
    }
    for (let i = 0; i < 10; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.7, 8), new THREE.MeshStandardMaterial({ color: "#d8dee6", roughness: 0.4, metalness: 0.5 }));
      body.rotation.x = Math.PI / 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 8), new THREE.MeshBasicMaterial({ color: "#ff5340" }));
      tip.rotation.x = -Math.PI / 2; tip.position.z = -1.15;
      const flameM = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.1, 8), new THREE.MeshBasicMaterial({ color: "#ffb340", transparent: true, opacity: 0.9 }));
      flameM.rotation.x = Math.PI / 2; flameM.position.z = 1.3;
      g.add(body, tip, flameM);
      g.visible = false; this.scene.add(g);
      this.missilesPool.push({ group: g, vel: new THREE.Vector3(), life: 0, target: null, active: false });
    }

    this.flame = this.playerMesh.getObjectByName("flame") ?? null;
    this.scene.add(this.playerMesh, this.playerBlob);

    this.world = new World(this.newSeed(), this.landRatio);
    this.scene.add(this.world.group);
    this.setupDemo(false);
    this.bindInput();
    this.bindUI();
    this.applySettingsToUI();
    this.applyRenderMode();
    this.onResize();
    window.addEventListener("resize", () => this.onResize());
    this.renderScoreList();
    this.updateHud();
    this.clock.start();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  newSeed() { return Math.floor(Math.random() * 1e9) % 2147483647; }
  preset(): (typeof PRESETS)[PresetKey] { return PRESETS[settings.preset]; }
  bombsEnabled() { return this.preset().bombs; }

  // ---------------- setup / UI ----------------
  onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const canvas = this.renderer.domElement;
    if (settings.retro) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(640, 480, false);
      canvas.classList.add("retro");
      canvas.style.width = "100%"; canvas.style.height = "100%";
    } else {
      this.renderer.setPixelRatio(this.pixelRatioCap);
      canvas.classList.remove("retro");
      this.renderer.setSize(w, h, false);
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
    }
  }
  applyRenderMode() { this.onResize(); }

  bindUI() {
    const click = (id: string, fn: () => void) => {
      $(id).addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); this.audio.unlock(); this.audio.uiClick(); fn(); });
    };
    click("btn-play", () => this.startRun());
    click("btn-again", () => this.startRun());
    click("btn-resume", () => this.resumeGame());
    click("btn-restart-run", () => this.startRun());
    click("btn-quit-title", () => this.toTitle());
    click("btn-gameover-title", () => this.toTitle());
    click("btn-next-wave", () => this.nextWave());
    click("btn-save-score", () => this.saveScore());
    click("btn-how", () => { $("how-panel").classList.toggle("hidden"); $("settings-panel").classList.add("hidden"); $("scores-panel").classList.add("hidden"); });
    click("btn-settings", () => { $("settings-panel").classList.toggle("hidden"); $("how-panel").classList.add("hidden"); $("scores-panel").classList.add("hidden"); });
    click("btn-scores", () => { $("scores-panel").classList.toggle("hidden"); $("how-panel").classList.add("hidden"); $("settings-panel").classList.add("hidden"); this.renderScoreList(); });

    const presetSel = $<HTMLSelectElement>("preset-sel");
    presetSel.addEventListener("change", () => {
      settings.preset = presetSel.value as PresetKey;
      if (settings.preset === "training") settings.autoLevel = true;
      if (settings.preset === "original") settings.autoLevel = false;
      ($("autolevel-toggle") as HTMLInputElement).checked = settings.autoLevel;
      saveSettings();
      this.updateHud();
    });
    const sens = $<HTMLInputElement>("sens");
    sens.addEventListener("input", () => { settings.sensitivity = Number(sens.value) / 100; $("sens-val").textContent = sens.value + "%"; saveSettings(); });
    $("invert-y").addEventListener("change", (e) => { settings.invertY = (e.target as HTMLInputElement).checked; saveSettings(); });
    $("autolevel-toggle").addEventListener("change", (e) => { settings.autoLevel = (e.target as HTMLInputElement).checked; saveSettings(); });
    $("retro-toggle").addEventListener("change", (e) => { settings.retro = (e.target as HTMLInputElement).checked; saveSettings(); this.applyRenderMode(); this.onResize(); });
    const vol = $<HTMLInputElement>("volume");
    vol.addEventListener("input", () => { settings.volume = Number(vol.value) / 100; this.audio.setVolume(settings.volume); saveSettings(); });

    document.querySelectorAll<HTMLButtonElement>(".rebind").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.rebinding = btn.dataset.bind as keyof Binds;
        btn.querySelector("span")!.textContent = "press a key…";
        btn.blur();
      });
    });
  }

  applySettingsToUI() {
    ($("preset-sel") as HTMLSelectElement).value = settings.preset;
    const sens = $<HTMLInputElement>("sens");
    sens.value = String(Math.round(settings.sensitivity * 100));
    $("sens-val").textContent = Math.round(settings.sensitivity * 100) + "%";
    ($("invert-y") as HTMLInputElement).checked = settings.invertY;
    ($("autolevel-toggle") as HTMLInputElement).checked = settings.autoLevel;
    ($("retro-toggle") as HTMLInputElement).checked = settings.retro;
    ($("volume") as HTMLInputElement).value = String(Math.round(settings.volume * 100));
    this.audio.setVolume(settings.volume);
    const label = (code: string) => code.replace(/^Key/, "").replace(/^Digit/, "").replace("Left", "L").replace("Right", "R");
    document.querySelectorAll<HTMLButtonElement>(".rebind").forEach((btn) => {
      const b = btn.dataset.bind as keyof Binds;
      btn.querySelector("span")!.textContent = b === "missile" && settings.binds.missile === "ShiftLeft" ? "Shift" : label(settings.binds[b]);
    });
  }

  // ---------------- input ----------------
  requestLock() {
    try {
      const p = (this.renderer.domElement as HTMLCanvasElement).requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === "function") p.catch(() => { /* fallback input still works */ });
    } catch { /* pointer lock unavailable */ }
  }
  exitLock() {
    this.suppressLockPause = true;
    if (document.pointerLockElement) document.exitPointerLock();
    else this.suppressLockPause = false;
  }

  bindInput() {
    const canvas = this.renderer.domElement;
    canvas.addEventListener("click", () => {
      this.audio.unlock();
      if (this.state === "playing" && !this.locked) this.requestLock();
    });
    document.addEventListener("pointerlockchange", () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked && this.state === "playing" && !this.suppressLockPause) this.pauseGame("Mouse released");
      this.suppressLockPause = false;
      this.mouseThrust = false; this.mouseFire = false;
      $("lock-hint").classList.toggle("hidden", !(this.state === "playing" && !this.locked));
    });
    document.addEventListener("mousemove", (e) => {
      if (this.state !== "playing" || this.dead) return;
      if (this.locked) {
        const s = 0.0021 * settings.sensitivity;
        this.stickX = clamp(this.stickX + e.movementX * s, -1, 1);
        const dy = e.movementY * s * (settings.invertY ? -1 : 1);
        this.stickY = clamp(this.stickY - dy, -1, 1);
      } else if (this.mouseThrust || this.mouseFire) {
        // Non-locked fallback: absolute stick relative to screen centre.
        const w = window.innerWidth, h = window.innerHeight;
        this.stickX = clamp((e.clientX - w / 2) / (w * 0.32), -1, 1);
        this.stickY = clamp(((settings.invertY ? e.clientY - h / 2 : h / 2 - e.clientY)) / (h * 0.32), -1, 1);
      }
    });
    const downTarget = (e: MouseEvent) => e.target === canvas || (e.target as HTMLElement)?.id === "hud";
    window.addEventListener("mousedown", (e) => {
      if (this.state !== "playing" || !downTarget(e)) return;
      this.audio.unlock();
      if (!this.locked) this.requestLock();
      if (e.button === 0) this.mouseThrust = true;
      if (e.button === 2) this.mouseFire = true;
      if (e.button === 1) { e.preventDefault(); this.launchMissile(); }
    });
    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouseThrust = false;
      if (e.button === 2) this.mouseFire = false;
    });
    window.addEventListener("contextmenu", (e) => { if (this.state === "playing") e.preventDefault(); });

    window.addEventListener("keydown", (e) => {
      if (this.rebinding) {
        e.preventDefault();
        if (e.code !== "Escape") {
          settings.binds[this.rebinding] = e.code;
          saveSettings(); this.applySettingsToUI();
        }
        this.rebinding = null;
        return;
      }
      if (e.code === settings.binds.zoom && this.state === "playing") { e.preventDefault(); this.radarZoom = !this.radarZoom; }
      if (e.code === "Tab" && this.state === "playing") e.preventDefault();
      this.keys.add(e.code);
      if (e.repeat) return;
      if (this.state === "playing") {
        if (e.code === settings.binds.missile) this.launchMissile();
        if (e.code === settings.binds.pulse) this.releasePulse();
        if (e.code === settings.binds.pause || e.code === "Escape") this.pauseGame();
      } else if (this.state === "paused") {
        if (e.code === settings.binds.pause || e.code === "Escape" || e.code === "Enter") this.resumeGame();
      }
      if (e.code === "KeyM") {
        this.audio.setMuted(!this.audio.muted);
        this.showMessage(this.audio.muted ? "SOUND OFF" : "SOUND ON", 1.1);
      }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => { this.keys.clear(); this.mouseThrust = false; this.mouseFire = false; });
  }

  // ---------------- flow ----------------
  show(id: string, on: boolean) { $(id).classList.toggle("hidden", !on); }
  showOnly(screen: string | null) {
    for (const s of ["title-screen", "pause-screen", "tally-screen", "gameover-screen"]) this.show(s, s === screen);
    this.show("hud", screen === null);
  }

  toTitle() {
    this.state = "title";
    this.exitLock();
    this.audio.setThrust(0);
    this.setupDemo(true);
    this.showOnly("title-screen");
  }

  startRun() {
    this.demoActive = false;
    this.audio.unlock();
    this.pixelRatioCap = this.basePixelCap;
    this.particleScale = 1; this.fpsEma = 16; this.adaptT = 2;
    if (!settings.retro) this.onResize();
    this.state = "playing";
    this.score = 0; this.lives = 4; this.missiles = 3; this.bombs = 2; this.nextLifeAt = 5000;
    this.shotsTotal = 0; this.hitsTotal = 0; this.killsTotal = 0;
    this.wave = 1; this.islandIndex = 0; this.landRatio = 0.68;
    this.world.dispose(); this.scene.remove(this.world.group);
    this.world = new World(this.newSeed(), this.landRatio);
    this.scene.add(this.world.group);
    this.clearEntities();
    this.resetPlayerToPad();
    this.showOnly(null);
    this.startWave(1, true);
    this.showMessage("WAVE 1 — DEFEND THE ISLAND!", 2.6);
    this.requestLock();
    this.updateHud();
  }

  startWave(n: number, freshIsland = false) {
    this.wave = n; this.waveTime = 0;
    this.waveShots = 0; this.waveHits = 0; this.waveKills = 0;
    this.waveGravity = 1 + 0.05 * Math.floor((n - 1) / 2);
    if (Math.min(1.35, this.waveGravity) !== this.waveGravity) this.waveGravity = Math.min(1.35, this.waveGravity);
    if (freshIsland) this.spawnMireling();
    const comp = waveComposition(n);
    const q: EnemyKind[] = [];
    const push = (k: EnemyKind, count: number) => { for (let i = 0; i < count; i++) q.push(k); };
    push("sower", comp.sower);
    push("duster", comp.duster);
    push("skimmer", comp.skimmer);
    push("dart", comp.dart);
    push("interceptor", comp.interceptor);
    push("lure", comp.lure);
    // First two are always sowers; shuffle the rest, but hold Interceptors
    // until about a third of the way through the wave (fairer wave-3 ramp).
    const rest = q.slice(2).sort(() => Math.random() - 0.5);
    const restStage = rest.filter((k) => k !== "interceptor");
    const fighters = rest.filter((k) => k === "interceptor");
    const insertAt = Math.floor(restStage.length / 3);
    this.spawnQueue = q.slice(0, 2).concat(restStage.slice(0, insertAt), fighters, restStage.slice(insertAt));
    this.spawnT = 0.8;
    this.waveActive = true;
    this.radarZoom = false;
  }

  nextWave() {
    this.show("tally-screen", false);
    this.state = "playing";
    const n = this.wave + 1;
    if ((n - 1) % 4 === 0) {
      // New island: less land, more water.
      this.islandIndex++;
      this.landRatio = Math.max(0.36, 0.68 - 0.055 * this.islandIndex);
      this.clearEntities();
      this.world.dispose(); this.scene.remove(this.world.group);
      this.world = new World(this.newSeed(), this.landRatio);
      this.scene.add(this.world.group);
      this.resetPlayerToPad();
      this.showMessage("NEW ISLAND — LESS LAND, MORE SEA", 2.6);
      this.startWave(n, true);
    } else {
      this.showMessage("WAVE " + n, 2.0);
      this.startWave(n, false);
    }
    this.showOnly(null);
    this.requestLock();
    this.updateHud();
  }

  pauseGame(reason = "") {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.audio.setThrust(0);
    $("pause-info").textContent = reason ? reason : `Wave ${this.wave} · Score ${fmtInt(this.score)}`;
    this.exitLock();
    this.showOnly("pause-screen");
  }
  resumeGame() {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.showOnly(null);
    this.requestLock();
  }

  waveCleared() {
    const frac = this.world.infectedFraction();
    const pct = Math.round((1 - frac) * 100);
    const bonus = pct * 10;
    this.state = "tally";
    this.audio.setThrust(0);
    this.audio.waveClear();
    this.addScore(bonus);
    if (!settings.trained) { settings.trained = true; saveSettings(); }
    $("tally-title").textContent = "WAVE " + this.wave + " CLEAR!";
    const acc = this.waveShots ? Math.round((100 * this.waveHits) / this.waveShots) : 0;
    const nextIsland = this.wave % 4 === 0;
    $("tally-stats").innerHTML =
      `<div>Kills <b>${this.waveKills}</b></div>` +
      `<div>Shots fired <b>${this.waveShots}</b> (accuracy ${acc}%)</div>` +
      `<div>Land still clean <b>${pct}%</b></div>` +
      `<div>Clean-land bonus <b>+${fmtInt(bonus)}</b></div>` +
      `<div>Score <b>${fmtInt(this.score)}</b></div>` +
      (nextIsland ? `<div><b>A new island awaits — less land, more sea.</b></div>` : ``);
    this.exitLock();
    this.showOnly("tally-screen");
    this.updateHud();
  }

  gameOver(reason: "infection" | "lives") {
    this.state = "gameover";
    this.audio.setThrust(0);
    this.audio.gameOver();
    $("gameover-title").textContent = reason === "infection" ? "THE ISLAND IS LOST" : "DOWN TO THE LAST LIFTER… GONE";
    const acc = this.shotsTotal ? Math.round((100 * this.hitsTotal) / this.shotsTotal) : 0;
    let note = "";
    if (this.score < 0) note = "Flying tip from the island's slugs: they score better than that. Let the cannon rest until the shot is sure.";
    else if (acc < 25 && this.shotsTotal > 60) note = "Tip: every round costs a point. Short, aimed bursts beat sky-spraying — and Seeker missiles love Fighters.";
    $("gameover-stats").innerHTML =
      `<div>Final score <b>${fmtInt(this.score)}</b></div>` +
      `<div>Waves survived <b>${this.wave}</b></div>` +
      `<div>Kills <b>${this.killsTotal}</b></div>` +
      `<div>Accuracy <b>${acc}%</b></div>` +
      `<div>Land infected at the end <b>${Math.round(this.world.infectedFraction() * 100)}%</b></div>`;
    $("gameover-note").textContent = note;
    ($("btn-save-score") as HTMLButtonElement).disabled = false;
    this.exitLock();
    this.showOnly("gameover-screen");
    this.updateHud();
  }

  // ---------------- scores ----------------
  loadScores(): { name: string; score: number; wave: number }[] {
    try { return JSON.parse(localStorage.getItem("redspore.scores.v1") || "[]"); } catch { return []; }
  }
  saveScore() {
    const name = (($("initials") as HTMLInputElement).value || "ACE").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) || "ACE";
    const scores = this.loadScores();
    scores.push({ name, score: Math.max(0, Math.round(this.score)), wave: this.wave });
    scores.sort((a, b) => b.score - a.score);
    try { localStorage.setItem("redspore.scores.v1", JSON.stringify(scores.slice(0, 10))); } catch { /* ignore */ }
    ($("btn-save-score") as HTMLButtonElement).disabled = true;
    this.renderScoreList();
    this.showMessage("SCORE SAVED!", 1.6);
  }
  renderScoreList() {
    const scores = this.loadScores();
    $("score-list").innerHTML = scores.length
      ? scores.map((s) => `<li><b>${s.name}</b> — ${fmtInt(s.score)} (wave ${s.wave})</li>`).join("")
      : "<li>No flights logged yet. The pad awaits.</li>";
  }

  // ---------------- player ----------------
  resetPlayerToPad() {
    const p = this.world.padPos;
    this.pos.set(p.x, p.y + 1.3, p.z);
    this.vel.set(0, 0, 0);
    this.yaw = Math.random() * Math.PI * 2;
    this.pitch = 0; this.stickX = 0; this.stickY = 0;
    this.fuel = 100; this.hp = this.preset().hp; this.invulnT = 0;
    this.grounded = true; this.onPad = true; this.dead = false; this.deadT = 0;
    this.playerMesh.visible = true;
    this.playerBlob.visible = true;
    this.syncPlayerMesh(0);
    this.camPos.copy(this.pos).add(new THREE.Vector3(0, 5, 12));
  }

  groundAt(x: number, z: number): number {
    const h = this.world.heightAt(x, z);
    return Math.max(h, 0); // water surface counts as ground level for altitude
  }

  addScore(n: number, pop?: string) {
    this.score += n;
    const award = awardExtraLives(this.score, this.nextLifeAt);
    if (award.livesGained > 0) {
      this.nextLifeAt = award.nextLifeAt;
      this.lives += award.livesGained;
      this.missiles += award.livesGained;
      if (this.bombsEnabled()) this.bombs += award.livesGained;
      this.showMessage("EXTRA LIFER! +1 SEEKER" + (this.bombsEnabled() ? " +1 PULSE" : ""), 2.2);
      this.audio.uiClick();
    }
    if (pop) {
      const el = $("score-pop");
      el.textContent = pop;
      el.classList.remove("show"); void el.offsetWidth; el.classList.add("show");
    }
  }

  damagePlayer(amount: number) {
    if (this.dead || this.invulnT > 0 || this.state !== "playing") return;
    this.hp -= amount;
    this.invulnT = 1.0;
    this.audio.hit();
    const flash = $("damage-flash");
    flash.style.opacity = "1";
    setTimeout(() => (flash.style.opacity = "0"), 140);
    if (this.hp <= 0) this.crashPlayer("SHOT DOWN!");
  }

  crashPlayer(message: string) {
    if (this.dead) return;
    this.dead = true; this.deadT = 1.7;
    this.playerMesh.visible = false;
    this.playerBlob.visible = false;
    this.spawnBurst(this.pos, 46, ["#ff9a3c", "#ff5340", "#8a8f96", "#ffd75e"], 9, 0.9, this.pos.y > this.groundAt(this.pos.x, this.pos.z) + 1 ? 6 : 3);
    this.spawnBurst(this.pos, 22, ["#ffb340", "#ff6b4a"], 5, 0.6, 2);
    this.audio.explosion(true);
    this.audio.setThrust(0);
    this.showMessage(message, 2.2);
    this.lives--;
    this.updateHud();
  }

  respawnCheck(dt: number) {
    if (!this.dead) return;
    this.deadT -= dt;
    if (this.deadT > 0) return;
    if (this.lives <= 0) { this.gameOver("lives"); return; }
    this.resetPlayerToPad();
    this.invulnT = 2;
  }

  stepPlayer(dt: number, autopilot: boolean) {
    const preset = this.preset();
    // --- stick sources
    if (autopilot) {
      if (this.demoActive) this.demoSteer(dt);
      else this.autopilotSteer(this.autopilotTarget(), dt);
    } else if (this.state === "playing" && !this.dead) {
      const keyRate = 2.4 * dt;
      let keyUsed = false;
      if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) { this.stickY = clamp(this.stickY + keyRate, -1, 1); keyUsed = true; }
      if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) { this.stickY = clamp(this.stickY - keyRate, -1, 1); keyUsed = true; }
      if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) { this.stickX = clamp(this.stickX - keyRate, -1, 1); keyUsed = true; }
      if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) { this.stickX = clamp(this.stickX + keyRate, -1, 1); keyUsed = true; }
      if (!keyUsed && settings.autoLevel) {
        const k = Math.exp(-1.6 * dt);
        this.stickX *= k; this.stickY *= k;
      }
    }
    // Pad safety: while sitting on the pad, ignore tilt until thrust is applied (the *Virus* fix).
    const thrustHeld = autopilot ? this.autopilotThrust : (this.mouseThrust || this.keys.has("KeyF"));
    if (this.grounded && this.onPad && !thrustHeld) {
      this.stickX = 0; this.stickY = 0;
    }

    const targetPitch = this.stickY * MAX_TILT;
    const pk = 1 - Math.exp(-10 * dt);
    this.pitch += (targetPitch - this.pitch) * pk;
    this.yaw -= this.stickX * 1.7 * dt;

    const euler = new THREE.Euler(-this.pitch, this.yaw, 0, "YXZ");
    const quat = new THREE.Quaternion().setFromEuler(euler);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);

    const groundY = this.groundAt(this.pos.x, this.pos.z);
    const agl = this.pos.y - groundY;
    const thrustOn = thrustHeld && !this.dead && this.fuel > 0 && agl < CEILING_AGL;
    if (thrustOn && !autopilot) this.fuel = Math.max(0, this.fuel - (100 / 45) * dt);
    if (autopilot) this.fuel = Math.max(this.fuel, 60);

    const grav = GRAVITY * preset.gravity * this.waveGravity;
    if (thrustOn) this.vel.addScaledVector(up, THRUST * dt);
    this.vel.y -= grav * dt;
    const dragK = Math.exp(-0.1 * dt);
    this.vel.multiplyScalar(dragK);

    if (this.grounded && this.onPad && !thrustHeld) {
      this.vel.set(0, 0, 0);
      this.pos.y = this.world.padPos.y + 1.3;
    } else if (this.grounded && !this.onPad && !thrustHeld) {
      this.vel.set(0, 0, 0);
      this.pos.y = groundY + 0.55;
    } else {
      this.grounded = false; this.onPad = false;
      this.pos.addScaledVector(this.vel, dt);
    }

    // Soft world bounds.
    if (Math.abs(this.pos.x) > HALF - 6 || Math.abs(this.pos.z) > HALF - 6) {
      this.pos.x = clamp(this.pos.x, -HALF + 6, HALF - 6);
      this.pos.z = clamp(this.pos.z, -HALF + 6, HALF - 6);
      this.vel.x *= -0.25; this.vel.z *= -0.25;
      if (this.elapsed - this.lastWarnT > 3) { this.lastWarnT = this.elapsed; this.showMessage("EDGE OF THE ISLAND — TURN BACK!", 1.6); }
    }

    // Ground / water / pad contact.
    const overWater = this.world.heightAt(this.pos.x, this.pos.z) < 0;
    const distPad = Math.hypot(this.pos.x - this.world.padPos.x, this.pos.z - this.world.padPos.z);
    const onPadZone = distPad <= this.world.padRadius + 1;
    const floorY = onPadZone ? this.world.padPos.y + 1.3 : groundY + 0.55;
    if (!this.grounded && this.pos.y <= floorY && !this.dead) {
      this.pos.y = floorY;
      const impact = -this.vel.y;
      const horiz = Math.hypot(this.vel.x, this.vel.z);
      const level = Math.abs(this.pitch) < preset.landingTol;
      const legal = canLand(Math.abs(this.pitch), impact, horiz, preset.landingTol);
      if (autopilot) {
        this.grounded = true; this.onPad = onPadZone; this.vel.set(0, 0, 0);
      } else if (overWater && !onPadZone) {
        this.audio.splash();
        this.crashPlayer("DITCHED IN THE SEA!");
      } else if (legal) {
        this.grounded = true; this.onPad = onPadZone;
        this.vel.set(0, 0, 0);
        if (onPadZone) this.showMessage("LANDED — REFUELLING", 1.4);
      } else {
        this.crashPlayer(!level ? "YOU CAME DOWN TILTED!" : "TOO FAST — THAT'S A CRATER!");
      }
    }

    // Refuel + rearm on pad (+1 munition/sec up to stock floors of 3 Seekers / 2 Pulse).
    if (!this.grounded || !this.onPad) { this.seekerRearmT = 0; this.pulseRearmT = 0; }
    if (this.grounded && this.onPad && !this.dead && this.state === "playing") {
      this.fuel = Math.min(100, this.fuel + 35 * dt);
      const sg = rearmGain(this.seekerRearmT, dt);
      this.seekerRearmT = sg.timer;
      if (sg.gain > 0 && this.missiles < 3) {
        this.missiles = Math.min(3, this.missiles + sg.gain);
        if (this.missiles >= 3) this.showMessage("SEEKERS REARMED!", 1.4);
      }
      if (this.bombsEnabled()) {
        const pg = rearmGain(this.pulseRearmT, dt);
        this.pulseRearmT = pg.timer;
        if (pg.gain > 0 && this.bombs < 2) {
          this.bombs = Math.min(2, this.bombs + pg.gain);
          if (this.bombs >= 2) this.showMessage("PULSE BOMBS REARMED!", 1.4);
        }
      }
    }
    if (this.fuel <= 0 && !this.grounded && !this.dead && !autopilot && this.state === "playing") {
      this.showMessage("OUT OF FUEL!", 1.2);
    }

    // Thrust plume + sound + particles.
    if (this.flame) {
      this.flame.visible = thrustOn;
      const s = 0.8 + Math.random() * 0.35;
      this.flame.scale.set(s, s, s);
    }
    if (!autopilot && this.state === "playing") {
      this.audio.setThrust(thrustOn ? 1 : 0, clamp(agl / 80, 0, 1));
      if (thrustOn && Math.random() < 0.7) {
        const back = this.pos.clone().addScaledVector(up, -1.1);
        this.spawnParticle(back.x, back.y, back.z,
          -up.x * 14 + (Math.random() - 0.5) * 3, -up.y * 14 + (Math.random() - 0.5) * 3, -up.z * 14 + (Math.random() - 0.5) * 3,
          0.35, new THREE.Color("#ffb340"), 4, 1.2, "generic");
      }
      if (this.fuel < 25 && !this.grounded) this.audio.lowFuel();
    }

    this.fireCd -= dt; this.missileCd -= dt; this.invulnT -= dt;
    const firing = !autopilot && this.state === "playing" && !this.dead && (this.mouseFire || this.keys.has("KeyG"));
    if (firing && this.fireCd <= 0) {
      this.fireCd = 0.09;
      this.fireCannon(fwd);
    }

    this.syncPlayerMesh(dt);
    // Blob shadow tracks terrain (or pad deck) below.
    let gy = this.groundAt(this.pos.x, this.pos.z);
    if (Math.hypot(this.pos.x - this.world.padPos.x, this.pos.z - this.world.padPos.z) <= this.world.padRadius + 1) {
      gy = Math.max(gy, this.world.padPos.y + 0.62);
    }
    this.playerBlob.position.set(this.pos.x, gy + 0.22, this.pos.z);
    const bs = clamp(1 + agl * 0.012, 1, 2.4);
    this.playerBlob.scale.set(bs, bs, bs);
    (this.playerBlob.material as THREE.MeshBasicMaterial).opacity = clamp(0.34 / (1 + agl * 0.01), 0.08, 0.34);
    this.playerBlob.visible = !this.dead;
    void fwd;
  }

  syncPlayerMesh(_dt: number) {
    this.playerMesh.position.copy(this.pos);
    const euler = new THREE.Euler(-this.pitch, this.yaw, clamp(-this.stickX * 0.35, -0.4, 0.4), "YXZ");
    this.playerMesh.quaternion.setFromEuler(euler);
    // Gimballed nozzle follows pitch; nav lights strobe.
    const nozzle = this.playerMesh.userData.nozzle as THREE.Group | undefined;
    if (nozzle) nozzle.rotation.x = this.pitch * 0.55;
    const navL = this.playerMesh.userData.navL as THREE.Object3D | undefined;
    const navR = this.playerMesh.userData.navR as THREE.Object3D | undefined;
    const navT = this.playerMesh.userData.navT as THREE.Object3D | undefined;
    if (navL) navL.visible = this.elapsed % 1.2 < 0.1;
    if (navR) navR.visible = (this.elapsed + 0.6) % 1.2 < 0.1;
    if (navT) navT.visible = this.elapsed % 0.9 < 0.45;
  }

  // Autopilot (attract mode): circuit around the island.
  autopilotThrust = false;
  autopilotTarget(): THREE.Vector3 {
    const a = (this.attractWp / 4) * Math.PI * 2;
    const tx = Math.cos(a) * 130, tz = Math.sin(a) * 130;
    const ty = Math.max(this.groundAt(tx, tz) + 20, this.world.padPos.y + 26);
    return new THREE.Vector3(tx, ty, tz);
  }
  autopilotSteer(wp: THREE.Vector3, _dt: number) {
    const to = wp.clone().sub(this.pos);
    const distH = Math.hypot(to.x, to.z);
    const desiredYaw = Math.atan2(-to.x, -to.z);
    let d = angleDelta(desiredYaw, this.yaw);
    this.stickX = clamp(-d * 1.4, -1, 1);
    this.stickY = this.pos.y < wp.y - 1.5 ? 0.42 : this.pos.y > wp.y + 3 ? -0.12 : 0.14;
    this.autopilotThrust = this.vel.y < 1.2 || this.pos.y < wp.y;
    if (distH < 22) this.attractWp = (this.attractWp + 1) % 4;
  }

  // ---------------- attract-mode demo director ----------------
  craftForward(): THREE.Vector3 {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.pitch, this.yaw, 0, "YXZ"));
    return new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  }

  setupDemo(rebuild: boolean) {
    this.demoActive = true;
    this.wave = 1;
    this.islandIndex = 0;
    this.landRatio = 0.68;
    if (rebuild) {
      this.clearEntities();
      this.world.dispose(); this.scene.remove(this.world.group);
      this.world = new World(this.newSeed(), this.landRatio);
      this.scene.add(this.world.group);
    } else {
      this.clearEntities();
    }
    this.resetPlayerToPad();
    this.spawnEnemy("sower", this.randomLandPoint(70, 200));
    this.spawnEnemy("sower", this.randomLandPoint(70, 200));
    this.spawnEnemy("skimmer", this.randomLandPoint(40, 170));
    for (const e of this.enemies) e.required = false; // demo cast never gates a wave
    this.demoElapsed = 0;
    this.demoLandings = 0;
    this.demoMissileCd = 3;
    this.demoRespawnT = 0;
    this.setDemoState("takeoff");
  }

  setDemoState(s: typeof this.demoState) {
    this.demoState = s;
    this.demoT = 0;
    if (s === "takeoff" || s === "parked") this.demoSortieT = 0;
  }

  demoSteer(dt: number) {
    if (this.demoState === "parked") {
      this.stickX = 0; this.stickY = 0; this.autopilotThrust = false;
      return;
    }
    // Grounded on terrain (not the pad): immediate recovery — pitch up, full thrust.
    if (this.grounded && !this.onPad) {
      this.stickY = -0.35; this.autopilotThrust = true;
      const p0 = this.demoPoint;
      const desiredYaw0 = Math.atan2(-(p0.x - this.pos.x), -(p0.z - this.pos.z));
      this.stickX = clamp(-angleDelta(desiredYaw0, this.yaw) * 1.6, -1, 1);
      return;
    }
    // Landing controller: velocity-servo approach. Pitch/thrust alone can't
    // brake horizontally without climbing (thrust beats gravity below ~63°
    // pitch), so the pilot inner-loops velocity directly — speed ∝ distance
    // to the pad, descending only when slow and close. Stick/thrust still
    // drive the visual attitude and flame.
    if (this.demoState === "land") {
      const pad = this.world.padPos;
      const dx = pad.x - this.pos.x, dz = pad.z - this.pos.z;
      const distH = Math.hypot(dx, dz);
      const horizSpeed = Math.hypot(this.vel.x, this.vel.z);
      const desSpeed = clamp(distH * 0.4, 0, 11);
      const speedErr = desSpeed - horizSpeed;
      const desiredYaw = Math.atan2(-dx, -dz);
      this.stickX = clamp(-angleDelta(desiredYaw, this.yaw) * 1.8, -1, 1);
      const descend = distH < 9 && horizSpeed < 8;
      const targetY = descend ? pad.y + 1.3 : pad.y + 12;
      const desVy = clamp((targetY - this.pos.y) * 0.5, -3.5, 6);
      const velErr = desVy - this.vel.y;
      this.stickY = clamp(0.25 - velErr * 0.06 + speedErr * 0.04, -0.35, 0.9);
      // During final descent keep thrust off (except arresting a fast sink):
      // thrust-on at hover pitch out-climbs gravity and stalls the descent.
      this.autopilotThrust = descend ? this.vel.y < -7 : velErr > -0.8 || horizSpeed < desSpeed + 2;
      const dirX = distH > 0.01 ? dx / distH : 0;
      const dirZ = distH > 0.01 ? dz / distH : 0;
      const rate = distH < 20 ? 4.5 : 0.8;
      const k = 1 - Math.exp(-rate * dt);
      this.vel.x += (dirX * desSpeed - this.vel.x) * k;
      this.vel.z += (dirZ * desSpeed - this.vel.z) * k;
      this.vel.y += (desVy - this.vel.y) * k;
      return;
    }
    const p = this.demoPoint;
    const dx = p.x - this.pos.x, dz = p.z - this.pos.z;
    const desiredYaw = Math.atan2(-dx, -dz);
    const d = angleDelta(desiredYaw, this.yaw);
    this.stickX = clamp(-d * 1.85, -1, 1);
    // Terrain shaping: aim above the ground ahead (not while landing/parked),
    // so the pilot hugs hills instead of flying into them.
    let targetY = p.y;
    {
      const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const aheadDist = clamp(this.vel.length() * 1.1 + 12, 18, 55);
      const ahead = this.pos.clone().addScaledVector(fwdH, aheadDist);
      targetY = Math.max(targetY, this.groundAt(ahead.x, ahead.z) + 11);
      const mid = this.pos.clone().addScaledVector(fwdH, aheadDist * 0.5);
      targetY = Math.max(targetY, this.groundAt(mid.x, mid.z) + 9);
      // Never demand a climb of more than 9 m above current altitude from
      // shaping alone — chasing a rising probe point balloons to the ceiling.
      // Genuine threats are handled by the recover state instead.
      targetY = Math.min(targetY, this.pos.y + 9);
    }
    const altErr = targetY - this.pos.y;
    const distH = Math.hypot(dx, dz);
    const desVy = clamp(altErr * 0.5, -8, 8);
    const velErr = desVy - this.vel.y;
    if (this.demoState === "recover") {
      this.stickY = -0.32;
      this.autopilotThrust = true;
      return;
    }
    const cruise = this.demoState === "engage" ? (distH > 45 ? 0.55 : 0.34) : distH > 40 ? 0.36 : 0.2;
    this.stickY = clamp(cruise - velErr * 0.09, -0.35, 1.0);
    // Thrust follows climb-rate error, NOT speed: at any pitch under ~63°
    // thrust beats gravity, so holding thrust for speed porpoises to the
    // ceiling. Speed comes from pitch-down dives while thrust cycles.
    this.autopilotThrust = velErr > -0.8 || this.vel.length() < 10;
  }

  spawnDemoMissile(target: Enemy) {
    const m = this.missilesPool.find((x) => !x.active);
    if (!m) return;
    const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    m.active = true; m.life = 7; m.target = target;
    m.group.visible = true;
    m.group.position.copy(this.pos).addScaledVector(fwdH, 3).add(new THREE.Vector3(0, -0.8, 0));
    m.vel.copy(fwdH).multiplyScalar(24).addScaledVector(this.vel, 0.5);
    this.audio.missileLaunch();
  }

  /**
   * AI pilot for attract mode: continuous emergent dogfighting over a live
   * island — pursuit with lead, cannon bursts, Seeker shots, terrain
   * avoidance/recovery, periodic pad landings. The demo cast respawns so
   * the action never runs dry; the island rebuilds every few landings.
   */
  updateAttract(dt: number) {
    if (!this.demoActive) return;
    this.demoT += dt;
    this.demoElapsed += dt;
    if (this.demoState === "engage" || this.demoState === "recover") this.demoSortieT += dt;
    this.demoMissileCd -= dt;
    const pad = this.world.padPos;

    // Keep the cast populated (2 Sowere + 1 Skimmer) so there's always action.
    this.demoRespawnT -= dt;
    if (this.demoRespawnT <= 0) {
      this.demoRespawnT = 2;
      const sowers = this.enemies.filter((e) => e.kind === "sower").length;
      if (sowers < 2) {
        this.spawnEnemy("sower", this.randomLandPoint(90, 220));
        const e = this.enemies[this.enemies.length - 1]; if (e) e.required = false;
      }
      if (!this.enemies.some((e) => e.kind === "skimmer")) {
        this.spawnEnemy("skimmer", this.randomLandPoint(60, 200));
        const e = this.enemies[this.enemies.length - 1]; if (e) e.required = false;
      }
    }

    const pickTarget = (): Enemy | null => {
      let best: Enemy | null = null, bd = Infinity;
      for (const e of this.enemies) {
        if (e.kind === "mireling") continue;
        const d = this.pos.distanceTo(e.group.position) + (e.kind === "sower" ? 0 : 40);
        if (d < bd) { bd = d; best = e; }
      }
      return best;
    };

    // Terrain-threat recovery trigger (never while parked/landing/on the pad).
    const agl = Math.max(0, this.pos.y - this.groundAt(this.pos.x, this.pos.z));
    if (this.demoState !== "recover" && this.demoState !== "parked" && this.demoState !== "land" && this.demoState !== "takeoff") {
      const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const ahead = this.pos.clone().addScaledVector(fwdH, 30);
      const threatened = (this.grounded && !this.onPad) || (!this.grounded && agl < 7) || (!this.grounded && this.pos.y < this.groundAt(ahead.x, ahead.z) + 8);
      if (threatened && !this.onPad) {
        this.demoPrevState = this.demoState;
        this.setDemoState("recover");
      }
    }

    switch (this.demoState) {
      case "takeoff": {
        this.demoPoint.set(pad.x, pad.y + 17, pad.z);
        if (this.pos.y > pad.y + 14 || this.demoT > 5) this.setDemoState("engage");
        break;
      }
      case "engage": {
        const t = pickTarget();
        if (!t) {
          const a = this.demoElapsed * 0.25;
          this.demoPoint.set(pad.x + Math.cos(a) * 120, pad.y + 24, pad.z + Math.sin(a) * 120);
          break;
        }
        const tp = t.group.position;
        const dist = this.pos.distanceTo(tp);
        const lead = clamp(dist / 45, 0, 1.2);
        const aim = tp.clone().addScaledVector(t.vel, lead);
        const back = t.vel.clone(); back.y = 0;
        if (back.lengthSq() > 0.1) back.normalize().multiplyScalar(-6);
        aim.add(back);
        aim.y += 3;
        this.demoPoint.copy(aim);
        // Cannon bursts when the nose is genuinely on the target.
        const fwd = this.craftForward();
        const to = tp.clone().sub(this.pos);
        const ang = fwd.angleTo(to.clone().normalize());
        if (ang < 0.16 && dist < 82 && dist > 9 && this.fireCd <= 0) {
          this.fireCd = 0.11;
          const dir = to.normalize();
          dir.x += (Math.random() - 0.5) * 0.015;
          dir.y += (Math.random() - 0.5) * 0.015;
          dir.z += (Math.random() - 0.5) * 0.015;
          dir.normalize();
          this.spawnBullet(this.pos.clone().addScaledVector(fwd, 3.8), dir.multiplyScalar(160), true);
        }
        // Occasional Seeker spectacle at Sowere.
        if (t.kind === "sower" && this.demoMissileCd <= 0 && dist > 35 && dist < 95 && ang < 0.35) {
          this.spawnDemoMissile(t);
          this.demoMissileCd = 7;
        }
        if (this.demoSortieT > 26) this.setDemoState("return");
        break;
      }
      case "recover": {
        const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        this.demoPoint.copy(this.pos).addScaledVector(fwdH, 36);
        this.demoPoint.y = this.groundAt(this.demoPoint.x, this.demoPoint.z) + 13;
        if (this.demoT > 0.8 && agl > 12 && this.vel.y > -2) {
          this.setDemoState(this.demoPrevState === "recover" ? "engage" : this.demoPrevState);
        } else if (this.demoT > 6) {
          this.setDemoState("return");
        }
        break;
      }
      case "return": {
        this.demoPoint.set(pad.x, pad.y + 15, pad.z);
        const distH = Math.hypot(pad.x - this.pos.x, pad.z - this.pos.z);
        if (distH < 13 || this.demoT > 12) this.setDemoState("land");
        break;
      }
      case "land": {
        const distH = Math.hypot(pad.x - this.pos.x, pad.z - this.pos.z);
        this.demoPoint.set(pad.x, pad.y + 1.3, pad.z); // landing controller in demoSteer flies the approach
        if (this.grounded && distH < 20) {
          // On the deck (or its flattened apron) — parked is parked, for the demo.
          this.demoLandings++;
          this.setDemoState("parked");
        } else if (this.grounded && !this.onPad && this.demoT > 1) {
          this.setDemoState("takeoff"); // touched down off-pad: climb out and retry the cycle
        }
        if (this.demoT > 16) this.setDemoState("return");
        break;
      }
      case "parked": {
        this.demoPoint.copy(this.pos);
        if (this.demoT > 2.2) {
          if (this.demoElapsed > 150 || this.demoLandings >= 3) this.setupDemo(true);
          else this.setDemoState("takeoff");
        }
        break;
      }
    }
  }

  // ---------------- weapons ----------------
  getBullet(): Bullet | null {
    return this.bullets.find((b) => !b.active) ?? null;
  }
  spawnBullet(from: THREE.Vector3, vel: THREE.Vector3, fromPlayer: boolean) {
    const b = this.getBullet();
    if (!b) return;
    b.active = true; b.fromPlayer = fromPlayer;
    b.life = fromPlayer ? 1.15 : 2.4;
    b.mesh.visible = true;
    b.mesh.position.copy(from);
    b.vel.copy(vel);
    (b.mesh.material as THREE.MeshBasicMaterial).color.set(fromPlayer ? "#ffd75e" : "#ff7a5e");
    b.mesh.lookAt(from.clone().add(vel));
  }
  fireCannon(fwd: THREE.Vector3) {
    const from = this.pos.clone().addScaledVector(fwd, 3.4);
    const vel = fwd.clone().multiplyScalar(155).addScaledVector(this.vel, 0.4);
    this.spawnBullet(from, vel, true);
    this.addScore(-1); // every round costs a point — the classic rule
    this.shotsTotal++; this.waveShots++;
    this.audio.shoot();
  }

  launchMissile() {
    if (this.state !== "playing" || this.dead || this.missileCd > 0) return;
    if (this.missiles <= 0) { this.showMessage("NO SEEKERS LEFT!", 1.4); return; }
    const target = this.pickTarget();
    if (!target) { this.showMessage("NO TARGET IN RANGE", 1.4); return; }
    const m = this.missilesPool.find((x) => !x.active);
    if (!m) return;
    this.missiles--; this.missileCd = 0.45;
    const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    m.active = true; m.life = 7; m.target = target;
    m.group.visible = true;
    m.group.position.copy(this.pos).addScaledVector(fwdH, 3).add(new THREE.Vector3(0, -0.8, 0));
    m.vel.copy(fwdH).multiplyScalar(22).addScaledVector(this.vel, 0.5);
    this.audio.missileLaunch();
    this.updateHud();
  }

  pickTarget(): Enemy | null {
    const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    let best: Enemy | null = null, bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.kind === "mireling" && e.group.position.y < 0) continue;
      const to = e.group.position.clone().sub(this.pos);
      const d = to.length();
      if (d > 170) continue;
      const dot = to.normalize().dot(fwdH);
      const score = d - dot * 45;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  releasePulse() {
    if (this.state !== "playing" || this.dead) return;
    if (!this.bombsEnabled()) { this.showMessage("NO PULSE BOMBS ON THIS DIFFICULTY", 1.6); return; }
    if (this.bombs <= 0) { this.showMessage("NO PULSE BOMBS LEFT!", 1.4); return; }
    this.bombs--;
    this.audio.pulse();
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 18, 12),
      new THREE.MeshBasicMaterial({ color: "#9fe8ff", wireframe: true, transparent: true, opacity: 0.85 })
    );
    mesh.position.copy(this.pos);
    this.scene.add(mesh);
    this.bursts.push({ mesh, t: 0, dur: 0.55 });
    const radius = 22;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.group.position.distanceTo(this.pos) <= radius + ENEMY_RADIUS[e.kind]) this.damageEnemy(e, 3);
    }
    this.updateHud();
  }

  // ---------------- enemies ----------------
  spawnMireling() {
    for (let k = 0; k < 80; k++) {
      const x = (Math.random() * 2 - 1) * (HALF - 40), z = (Math.random() * 2 - 1) * (HALF - 40);
      if (this.world.heightAt(x, z) < -2) { this.spawnEnemy("mireling", new THREE.Vector3(x, -1, z)); return; }
    }
  }

  spawnEnemy(kind: EnemyKind, at?: THREE.Vector3) {
    const group = makeEnemy(kind);
    const blob = makeBlobShadow(kind === "duster" ? 6 : 3);
    const e: Enemy = {
      kind, group, blob,
      vel: new THREE.Vector3(), heading: 0, hp: 1, blighted: false,
      fireT: 1 + Math.random() * 1.5, emitT: Math.random() * 0.1, thinkT: 0,
      waypoint: new THREE.Vector3(), phase: Math.random() * Math.PI * 2,
      speed: 10, shieldUp: false, score: SCORE_VALUE[kind], required: kind !== "mireling",
      surfaceT: 6 + Math.random() * 6, submerged: true,
    };
    const wScale = 1 + (this.wave - 1) * 0.03;
    switch (kind) {
      case "sower": {
        e.hp = 1; e.speed = 6.5 * wScale;
        const p = at ?? this.randomLandPoint(60, 220);
        group.position.copy(p); group.position.y = this.groundAt(p.x, p.z) + 3.4;
        e.waypoint.copy(group.position);
        break;
      }
      case "duster": {
        e.hp = 3; e.speed = 33 + this.wave * 0.6;
        const side = Math.random() < 0.5 ? -1 : 1;
        const z = (Math.random() * 2 - 1) * 150;
        group.position.set(side * (HALF + 30), 68, z);
        e.heading = side < 0 ? Math.PI / 2 : -Math.PI / 2; // yaw for +x / -x travel (forward=-Z convention)
        e.vel.set(-side * e.speed, 0, 0);
        break;
      }
      case "skimmer": {
        e.hp = 1; e.speed = 12 * wScale;
        const p = at ?? this.randomLandPoint(40, 230);
        group.position.copy(p); group.position.y = this.groundAt(p.x, p.z) + 17;
        e.waypoint.copy(group.position);
        break;
      }
      case "dart": {
        e.hp = 1; e.speed = 17;
        const a = Math.random() * Math.PI * 2;
        group.position.copy(this.pos).add(new THREE.Vector3(Math.cos(a) * 85, 26, Math.sin(a) * 85));
        group.position.y = Math.max(group.position.y, this.groundAt(group.position.x, group.position.z) + 18);
        break;
      }
      case "interceptor": {
        e.hp = 2; e.shieldUp = true; e.speed = 19 * wScale;
        const p = at ?? this.randomLandPoint(120, 240);
        group.position.copy(p); group.position.y = this.groundAt(p.x, p.z) + 32;
        const sh = group.getObjectByName("shield");
        if (sh) sh.visible = true;
        break;
      }
      case "lure": {
        e.hp = 3; e.speed = 8.5;
        const p = at ?? this.randomLandPoint(160, 240);
        group.position.copy(p); group.position.y = this.groundAt(p.x, p.z) + 34;
        e.beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 1.1, 1, 8, 1, true),
          new THREE.MeshBasicMaterial({ color: "#ff5aa0", transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide })
        );
        e.beam.visible = false;
        this.scene.add(e.beam);
        break;
      }
      case "mireling": {
        e.hp = 1; e.speed = 4.5;
        group.position.copy(at ?? new THREE.Vector3(0, -1, 0));
        e.waypoint.copy(group.position);
        break;
      }
    }
    this.scene.add(group, blob);
    this.enemies.push(e);
  }

  randomLandPoint(minR: number, maxR: number): THREE.Vector3 {
    for (let k = 0; k < 60; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = minR + Math.random() * (maxR - minR);
      const x = clamp(Math.cos(a) * r, -HALF + 20, HALF - 20);
      const z = clamp(Math.sin(a) * r, -HALF + 20, HALF - 20);
      if (this.world.heightAt(x, z) > 0.8) return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(0, 0, 0);
  }

  removeEnemy(idx: number) {
    const e = this.enemies[idx];
    this.scene.remove(e.group, e.blob);
    if (e.beam) this.scene.remove(e.beam);
    e.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else if (mat) mat.dispose();
    });
    (e.blob.material as THREE.Material).dispose();
    e.blob.geometry.dispose();
    this.enemies.splice(idx, 1);
  }

  clearEntities() {
    for (let i = this.enemies.length - 1; i >= 0; i--) this.removeEnemy(i);
    for (const b of this.bullets) { b.active = false; b.mesh.visible = false; }
    for (const m of this.missilesPool) { m.active = false; m.group.visible = false; }
    for (const c of this.canisters) { this.scene.remove(c.group); }
    this.canisters = [];
    for (const bx of this.bursts) this.scene.remove(bx.mesh);
    this.bursts = [];
    this.spawnQueue = [];
  }

  damageEnemy(e: Enemy, dmg: number) {
    const idx = this.enemies.indexOf(e);
    if (idx < 0) return;
    if (e.kind === "interceptor" && e.shieldUp && dmg === 1) {
      e.shieldUp = false;
      const sh = e.group.getObjectByName("shield");
      if (sh) sh.visible = false;
      this.spawnBurst(e.group.position, 12, ["#b18cff", "#ffffff"], 6, 0.35, 2);
      e.hp -= 0; // shield absorbed it; hull still needs its hits — count shield hit as one of the two
      e.hp -= 1;
    } else {
      e.hp -= dmg;
    }
    if (e.hp > 0) {
      this.spawnBurst(e.group.position, 6, ["#ffd75e", "#ff9a3c"], 5, 0.3, 1);
      return;
    }
    // Kill.
    const big = e.kind === "duster" || e.kind === "lure" || e.kind === "interceptor";
    this.spawnBurst(e.group.position, big ? 60 : 30, ["#ff9a3c", "#ff5340", "#ffd75e", "#8a8f96"], 9, 0.9, 3);
    this.audio.explosion(big);
    this.killsTotal++; this.waveKills++;
    this.addScore(e.score, "+" + fmtInt(e.score));
    if (e.kind === "mireling") {
      this.world.infectAt(e.group.position.x, e.group.position.z, 0.35, 10);
      this.showMessage("MIRELING DOWN! +500 — AND A PUFF OF SPORE…", 2.2);
    }
    this.removeEnemy(idx);
    this.updateHud();
  }

  enemyFire(e: Enemy, dt: number) {
    e.fireT -= dt;
    if (e.fireT > 0 || this.dead) return;
    const dist = e.group.position.distanceTo(this.pos);
    const range = e.kind === "interceptor" ? 78 : 68;
    if (dist > range) { e.fireT = 0.3; return; }
    const interval = e.kind === "interceptor" ? 1.05 : e.blighted ? 1.15 : 1.7;
    e.fireT = interval * (0.8 + Math.random() * 0.5);
    const speed = 52;
    const flight = dist / speed;
    const aim = this.pos.clone().addScaledVector(this.vel, flight * (e.blighted ? 0.9 : 0.65));
    const spread = e.blighted ? 1.1 : 2.6;
    const shots = e.kind === "interceptor" ? 3 : 2;
    for (let i = 0; i < shots; i++) {
      const dir = aim.sub(e.group.position).normalize();
      dir.x += (Math.random() - 0.5) * spread * 0.04;
      dir.y += (Math.random() - 0.5) * spread * 0.04;
      dir.z += (Math.random() - 0.5) * spread * 0.04;
      dir.normalize();
      this.spawnBullet(e.group.position.clone(), dir.multiplyScalar(speed), false);
    }
    const now = performance.now();
    if (now - this.lastEnemySnd > 140) { this.lastEnemySnd = now; this.audio.enemyShoot(); }
  }

  steerToward(e: Enemy, target: THREE.Vector3, speed: number, dt: number, responsiveness = 1.6, keepY = true) {
    const desired = target.clone().sub(e.group.position);
    if (keepY) desired.y = 0;
    const d = desired.length();
    if (d > 0.01) desired.normalize().multiplyScalar(speed);
    const k = 1 - Math.exp(-responsiveness * dt);
    e.vel.lerp(desired, k);
    if (!keepY) e.vel.y = clamp(e.vel.y, -speed, speed);
    e.group.position.addScaledVector(e.vel, dt);
    this.faceVelocity(e, dt);
    return d;
  }
  faceVelocity(e: Enemy, _dt: number) {
    const horiz = Math.hypot(e.vel.x, e.vel.z);
    if (horiz > 0.4) e.heading = Math.atan2(-e.vel.x, -e.vel.z);
    const pitchVis = clamp(Math.atan2(e.vel.y, Math.max(horiz, 0.001)) * 0.6, -0.6, 0.6);
    e.group.rotation.order = "YXZ";
    e.group.rotation.set(-pitchVis, e.heading, clamp(-e.vel.x * 0.004, -0.3, 0.3));
  }

  updateEnemies(dt: number) {
    this.spawnT -= dt;
    const activeRequired = this.enemies.filter((e) => e.required).length;
    if (this.spawnQueue.length && this.spawnT <= 0 && activeRequired < 9 && this.state === "playing") {
      const kind = this.spawnQueue.shift()!;
      this.spawnEnemy(kind);
      if (kind === "interceptor") this.showMessage("INTERCEPTOR DETECTED!", 2.0);
      this.spawnT = Math.max(0.55, 1.3 - this.wave * 0.06);
    }

    for (let idx = this.enemies.length - 1; idx >= 0; idx--) {
      const e = this.enemies[idx];
      const gp = e.group.position;
      e.phase += dt;
      e.thinkT -= dt;
      const ground = this.groundAt(gp.x, gp.z);

      switch (e.kind) {
        case "sower": {
          if (e.thinkT <= 0) {
            e.thinkT = 5 + Math.random() * 5;
            const p = this.randomLandPoint(20, 235);
            e.waypoint.set(p.x, 0, p.z);
          }
          this.steerToward(e, e.waypoint, e.speed, dt, 1.1);
          const targetY = this.groundAt(gp.x, gp.z) + 3.4 + Math.sin(e.phase * 1.3) * 0.7;
          gp.y += (targetY - gp.y) * Math.min(1, dt * 2);
          e.emitT -= dt;
          if (e.emitT <= 0) {
            e.emitT = 0.07;
            for (let i = 0; i < 2; i++) {
              this.spawnParticle(gp.x + (Math.random() - 0.5) * 3, gp.y - 1.6, gp.z + (Math.random() - 0.5) * 3,
                (Math.random() - 0.5) * 2, -1.5 - Math.random() * 2, (Math.random() - 0.5) * 2,
                1.4, new THREE.Color("#e83a26"), 7, 0.4, "virus");
            }
          }
          break;
        }
        case "duster": {
          gp.addScaledVector(e.vel, dt);
          if (Math.abs(gp.x) > HALF + 45 || Math.abs(gp.z) > HALF + 45) {
            e.vel.x *= -1; e.vel.z *= -1; gp.x = clamp(gp.x, -HALF - 40, HALF + 40); gp.z = clamp(gp.z, -HALF - 40, HALF + 40);
          }
          e.heading = Math.atan2(-e.vel.x, -e.vel.z);
          e.group.rotation.order = "YXZ";
          e.group.rotation.set(0, e.heading, 0);
          e.emitT -= dt;
          if (e.emitT <= 0 && Math.abs(gp.x) < HALF - 20 && Math.abs(gp.z) < HALF - 20) {
            e.emitT = 0.8;
            this.dropCanister(gp.clone());
          }
          break;
        }
        case "skimmer": {
          // Blighted-in-waiting: seek mutated trees.
          let target = e.waypoint;
          if (!e.blighted) {
            const mt = this.world.mutatedTreeNear(gp.x, gp.z, 160);
            if (mt) {
              target = mt.pos.clone(); target.y = mt.pos.y + 3;
              if (gp.distanceTo(target) < 8) this.makeBlighted(e);
            }
          }
          if (e.thinkT <= 0 && (!e.blighted || !this.world.mutatedTreeNear(gp.x, gp.z, 160))) {
            e.thinkT = 6 + Math.random() * 5;
            const p = this.randomLandPoint(20, 235);
            e.waypoint.set(p.x, 0, p.z);
          }
          const distPlayer = gp.distanceTo(this.pos);
          const engages = distPlayer < 75 && !this.dead;
          const dest = engages ? this.pos.clone() : target;
          this.steerToward(e, dest, e.speed * (e.blighted ? 1.4 : 1), dt, 1.7);
          const minAlt = this.groundAt(gp.x, gp.z) + 6;
          const wantY = engages ? clamp(this.pos.y + 2, minAlt, this.groundAt(gp.x, gp.z) + 40) : this.groundAt(gp.x, gp.z) + 15 + Math.sin(e.phase) * 3;
          gp.y += (wantY - gp.y) * Math.min(1, dt * 1.8);
          gp.y = Math.max(gp.y, minAlt);
          if (engages) this.enemyFire(e, dt);
          break;
        }
        case "dart": {
          const target = this.dead ? gp : this.pos.clone().addScaledVector(this.vel, 0.35);
          const desired = target.sub(gp).normalize().multiplyScalar(Math.min(34, e.speed + this.elapsed % 1));
          e.vel.lerp(desired, Math.min(1, dt * 2.2));
          gp.addScaledVector(e.vel, dt);
          this.faceVelocity(e, dt);
          e.emitT -= dt; // reuse as life fuse
          e.fireT += dt;
          if (e.fireT > 14) { this.dartExplode(e, idx); continue; }
          if (gp.y <= ground + 1.2) { this.dartExplode(e, idx); continue; }
          if (!this.dead && gp.distanceTo(this.pos) < ENEMY_RADIUS.dart + 2.2) {
            this.damagePlayer(1);
            this.dartExplode(e, idx);
            continue;
          }
          break;
        }
        case "interceptor": {
          const target = this.dead ? e.waypoint : this.pos.clone().addScaledVector(this.vel, 0.3);
          this.steerToward(e, target, e.speed, dt, 2.0);
          const minAlt = ground + 7;
          const wantY = this.dead ? ground + 26 : clamp(this.pos.y + 3, minAlt, ground + 55);
          gp.y += (wantY - gp.y) * Math.min(1, dt * 2.2);
          gp.y = Math.max(gp.y, minAlt);
          const sh = e.group.getObjectByName("shield");
          if (sh) { sh.visible = e.shieldUp; sh.rotation.y += dt * 2; sh.rotation.x += dt * 1.3; }
          if (!this.dead) this.enemyFire(e, dt);
          break;
        }
        case "lure": {
          const dp = gp.distanceTo(this.pos);
          let dest = e.waypoint;
          if (e.thinkT <= 0) {
            e.thinkT = 7 + Math.random() * 5;
            const p = this.randomLandPoint(30, 230);
            e.waypoint.set(p.x, 0, p.z);
          }
          if (!this.dead && dp < 90) {
            // Hold station ~30 m from the player.
            const away = gp.clone().sub(this.pos).setY(0).normalize().multiplyScalar(30);
            dest = this.pos.clone().add(away); dest.y = gp.y;
          }
          this.steerToward(e, dest, e.speed, dt, 1.2);
          const wantY = Math.max(ground + 16, this.dead ? ground + 22 : this.pos.y + 7);
          gp.y += (wantY - gp.y) * Math.min(1, dt * 1.6);
          e.group.rotation.y += dt * 0.7;
          // Tractor beam.
          const beaming = !this.dead && dp < 48 && e.beam !== undefined;
          if (e.beam) {
            e.beam.visible = beaming;
            if (beaming) {
              const mid = gp.clone().add(this.pos).multiplyScalar(0.5);
              e.beam.position.copy(mid);
              e.beam.scale.set(1, dp, 1);
              const dir = this.pos.clone().sub(gp).normalize();
              e.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
              const toLure = gp.clone().sub(this.pos).normalize();
              this.vel.addScaledVector(toLure, 16 * dt * (1 - dp / 55));
              this.fuel = Math.max(0, this.fuel - 4 * dt);
              if (this.elapsed - this.lastWarnT > 2.4) { this.lastWarnT = this.elapsed; this.showMessage("TRACTOR BEAM — BREAK FREE!", 1.4); }
            }
          }
          break;
        }
        case "mireling": {
          e.surfaceT -= dt;
          if (e.surfaceT <= 0) {
            e.submerged = !e.submerged;
            e.surfaceT = e.submerged ? 6 + Math.random() * 7 : 3.5 + Math.random() * 2.5;
          }
          if (e.thinkT <= 0) {
            e.thinkT = 6 + Math.random() * 6;
            for (let k = 0; k < 40; k++) {
              const x = (Math.random() * 2 - 1) * (HALF - 30), z = (Math.random() * 2 - 1) * (HALF - 30);
              if (this.world.heightAt(x, z) < -1.5) { e.waypoint.set(x, 0, z); break; }
            }
          }
          this.steerToward(e, e.waypoint, e.speed, dt, 1.2);
          const targetY = e.submerged ? -1.6 : 1.1 + Math.sin(e.phase * 2.2) * 0.5;
          gp.y += (targetY - gp.y) * Math.min(1, dt * 1.8);
          if (!e.submerged && Math.random() < dt * 1.2) {
            this.spawnBurst(gp.clone().setY(0.4), 8, ["#bfe8ff", "#5fb8d8"], 4, 0.5, 2);
            if (performance.now() - this.lastSplashSnd > 800) { this.lastSplashSnd = performance.now(); this.audio.splash(); }
          }
          break;
        }
      }

      // Keep inside the island airspace.
      gp.x = clamp(gp.x, -HALF - 60, HALF + 60);
      gp.z = clamp(gp.z, -HALF - 60, HALF + 60);

      // Body collision with player.
      if (!this.dead && e.kind !== "mireling" && e.kind !== "dart") {
        const rr = ENEMY_RADIUS[e.kind] + 2.0;
        if (gp.distanceToSquared(this.pos) < rr * rr) {
          this.damagePlayer(1);
          this.damageEnemy(e, 1);
          continue;
        }
      }

      // Blob shadow.
      const gy = this.groundAt(gp.x, gp.z);
      e.blob.position.set(gp.x, gy + 0.2, gp.z);
      e.blob.visible = e.kind !== "mireling" || gp.y > -0.5;
      const bs = clamp(1 + Math.max(0, gp.y - gy) * 0.01, 1, 2.2);
      e.blob.scale.set(bs, bs, bs);
    }

    // Canisters (Bomber virus packets on parachutes).
    for (let i = this.canisters.length - 1; i >= 0; i--) {
      const c = this.canisters[i];
      c.vel.y = Math.max(c.vel.y - 3 * dt, -3.5);
      c.group.position.addScaledVector(c.vel, dt);
      c.group.position.x += Math.sin(this.elapsed * 2 + i) * dt * 1.6;
      c.life -= dt;
      const p = c.group.position;
      if (p.y <= this.groundAt(p.x, p.z) + 0.8 || c.life <= 0) {
        if (this.world.heightAt(p.x, p.z) > 0) {
          this.world.infectAt(p.x, p.z, 0.55, 13);
          this.spawnBurst(p.clone().setY(this.groundAt(p.x, p.z) + 1), 16, ["#e83a26", "#ff7a5e"], 5, 0.6, 2);
        }
        this.scene.remove(c.group);
        this.canisters.splice(i, 1);
      }
    }
  }

  dartExplode(e: Enemy, idx: number) {
    this.spawnBurst(e.group.position, 22, ["#ff9a3c", "#ff5340", "#ffd75e"], 7, 0.6, 2);
    this.audio.explosion(false);
    this.removeEnemy(idx);
  }

  makeBlighted(e: Enemy) {
    e.blighted = true;
    recolorBlighted(e.group);
    e.score = 200;
    this.showMessage("IT'S MUTATED — BLIGHTED SKIMMER!", 2.0);
    this.spawnBurst(e.group.position, 18, ["#c43ac8", "#ff5ad2", "#7ee081"], 6, 0.5, 1);
  }

  dropCanister(at: THREE.Vector3) {
    const g = new THREE.Group();
    const packet = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 7), new THREE.MeshStandardMaterial({ color: "#c22e20", roughness: 0.6 }));
    const chute = new THREE.Mesh(new THREE.ConeGeometry(1.9, 1.1, 8, 1, true), new THREE.MeshStandardMaterial({ color: "#e8e0cc", side: THREE.DoubleSide, roughness: 1 }));
    chute.position.y = 2.2;
    g.add(packet, chute);
    g.position.copy(at).y -= 2;
    this.scene.add(g);
    this.canisters.push({ group: g, vel: new THREE.Vector3((Math.random() - 0.5) * 2, -1, (Math.random() - 0.5) * 2), life: 40 });
  }

  // ---------------- projectiles & fx ----------------
  updateBullets(dt: number) {
    for (const b of this.bullets) {
      if (!b.active) continue;
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      const p = b.mesh.position;
      let deadBullet = b.life <= 0;
      const groundH = this.world.heightAt(p.x, p.z);
      if (!deadBullet && p.y <= Math.max(groundH, 0) + 0.15) {
        deadBullet = true;
        if (groundH < 0) {
          this.spawnBurst(p.clone().setY(0.3), 8, ["#bfe8ff", "#7ec8e8"], 4, 0.45, 2);
          if (b.fromPlayer && performance.now() - this.lastSplashSnd > 300) { this.lastSplashSnd = performance.now(); this.audio.splash(); }
        } else {
          this.spawnBurst(p, 5, ["#cbb37e", "#a68a5c"], 3, 0.4, 1);
        }
      }
      if (!deadBullet && b.fromPlayer) {
        // Towers first (the radar-blindness system).
        for (const t of this.world.towers) {
          if (!t.alive) continue;
          const baseY = t.pos.y - 8;
          if (Math.abs(p.x - t.pos.x) < 2.2 && Math.abs(p.z - t.pos.z) < 2.2 && p.y > baseY - 1 && p.y < t.pos.y + 1.5) {
            t.alive = false;
            t.head.rotation.z = 1.35; t.head.position.y = 1.6;
            this.audio.towerDown();
            this.showMessage("RADAR TOWER DESTROYED — SECTOR DARK!", 2.4);
            this.spawnBurst(t.pos.clone(), 26, ["#ffd75e", "#ff9a3c", "#9aa4ae"], 7, 0.8, 3);
            deadBullet = true;
            break;
          }
        }
      }
      if (!deadBullet && b.fromPlayer) {
        for (let i = this.enemies.length - 1; i >= 0; i--) {
          const e = this.enemies[i];
          if (e.kind === "mireling" && e.group.position.y < 0) continue;
          const rr = ENEMY_RADIUS[e.kind] + 0.8;
          if (p.distanceToSquared(e.group.position) < rr * rr) {
            this.hitsTotal++; this.waveHits++;
            this.damageEnemy(e, 1);
            deadBullet = true;
            break;
          }
        }
      }
      if (!deadBullet && !b.fromPlayer && !this.dead && this.state === "playing") {
        if (p.distanceToSquared(this.pos) < 2.1 * 2.1) {
          this.damagePlayer(1);
          deadBullet = true;
        }
      }
      if (deadBullet) { b.active = false; b.mesh.visible = false; }
    }
  }

  updateMissiles(dt: number) {
    for (const m of this.missilesPool) {
      if (!m.active) continue;
      m.life -= dt;
      if (m.life <= 0) { m.active = false; m.group.visible = false; continue; }
      if (!m.target || !this.enemies.includes(m.target)) m.target = this.pickTarget();
      const speed = Math.min(72, m.vel.length() + 60 * dt);
      if (m.target) {
        const tp = m.target.group.position.clone().addScaledVector(m.target.vel, 0.25);
        const desired = tp.sub(m.group.position).normalize().multiplyScalar(speed);
        const dir = m.vel.clone().normalize();
        const nd = dir.lerp(desired.normalize(), Math.min(1, 2.6 * dt)).normalize();
        m.vel.copy(nd).multiplyScalar(speed);
        const rr = ENEMY_RADIUS[m.target.kind] + 1.6;
        if (m.group.position.distanceToSquared(m.target.group.position) < rr * rr) {
          this.damageEnemy(m.target, 2);
          m.active = false; m.group.visible = false;
          continue;
        }
      }
      m.group.position.addScaledVector(m.vel, dt);
      m.group.lookAt(m.group.position.clone().add(m.vel));
      m.group.rotateY(Math.PI); // model nose is -Z; lookAt points +Z at the target
      if (Math.random() < 0.65) {
        const p = m.group.position;
        this.spawnParticle(p.x, p.y, p.z, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2,
          0.7, new THREE.Color("#cfd6dd"), 2, 0.6, "generic");
      }
      const gy = this.groundAt(m.group.position.x, m.group.position.z);
      if (m.group.position.y <= gy + 0.4) {
        this.spawnBurst(m.group.position, 14, ["#ff9a3c", "#8a8f96"], 6, 0.5, 2);
        m.active = false; m.group.visible = false;
      }
    }
    // Pulse-bomb rings.
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const fx = this.bursts[i];
      fx.t += dt;
      const k = fx.t / fx.dur;
      if (k >= 1) { this.scene.remove(fx.mesh); fx.mesh.geometry.dispose(); (fx.mesh.material as THREE.Material).dispose(); this.bursts.splice(i, 1); continue; }
      const s = 1 + k * 22;
      fx.mesh.scale.set(s, s, s);
      (fx.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - k);
    }
  }

  spawnParticle(x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, color: THREE.Color, grav: number, drag: number, kind: Particle["kind"]) {
    const p = this.particles[this.pCursor];
    this.pCursor = (this.pCursor + 1) % this.particles.length;
    p.active = true; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = life; p.maxLife = life; p.grav = grav; p.drag = drag;
    p.r = color.r; p.g = color.g; p.b = color.b; p.kind = kind;
  }
  spawnBurst(at: THREE.Vector3, count: number, colors: string[], speed: number, life: number, grav: number) {
    const cols = colors.map((c) => new THREE.Color(c));
    const n = Math.max(1, Math.round(count * this.particleScale));
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 2 - 1);
      const sp = speed * (0.3 + Math.random() * 0.9);
      this.spawnParticle(at.x, at.y, at.z,
        Math.sin(ph) * Math.cos(th) * sp, Math.abs(Math.cos(ph)) * sp * 0.8 + 1, Math.sin(ph) * Math.sin(th) * sp,
        life * (0.5 + Math.random() * 0.8), cols[Math.floor(Math.random() * cols.length)], grav, 1.4, "generic");
    }
  }
  updateParticles(dt: number) {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const o = i * 3;
      if (!p.active) { this.pPos[o + 1] = -999; continue; }
      p.life -= dt;
      if (p.life <= 0) { p.active = false; this.pPos[o + 1] = -999; continue; }
      p.vy -= p.grav * dt;
      const dk = Math.exp(-p.drag * dt);
      p.vx *= dk; p.vy *= dk; p.vz *= dk;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.kind === "virus") {
        const gh = this.world.heightAt(p.x, p.z);
        if (p.y <= Math.max(gh, 0) + 0.2) {
          if (gh > 0) this.world.infectAt(p.x, p.z, 0.13, 6.5);
          p.active = false; this.pPos[o + 1] = -999; continue;
        }
      } else if (p.y < this.world.heightAt(p.x, p.z)) {
        p.y = this.world.heightAt(p.x, p.z);
        p.vy = 0;
      }
      this.pPos[o] = p.x; this.pPos[o + 1] = p.y; this.pPos[o + 2] = p.z;
      const f = 0.35 + 0.65 * (p.life / p.maxLife);
      this.pCol[o] = p.r * f; this.pCol[o + 1] = p.g * f; this.pCol[o + 2] = p.b * f;
    }
    (this.pGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.pGeo.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * Terrain line-of-sight resolver for cameras: samples the segment from the
   * ship to the desired camera point and lifts the camera (or pulls it
   * closer, for severe blockages) until the segment clears the ground —
   * so the ship never disappears behind a ridge between camera and craft.
   */
  clearCameraLOS(desired: THREE.Vector3, target: THREE.Vector3): THREE.Vector3 {
    const out = desired.clone();
    for (let attempt = 0; attempt < 3; attempt++) {
      const seg = out.clone().sub(target);
      const len = seg.length();
      if (len < 0.01) break;
      let lift = 0;
      const steps = Math.max(2, Math.ceil(len / 3));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        if (t < 0.12) continue; // right at the ship: never mind
        const px = target.x + seg.x * t;
        const py = target.y + seg.y * t;
        const pz = target.z + seg.z * t;
        const clearance = this.groundAt(px, pz) + 1.3;
        if (py < clearance) lift = Math.max(lift, (clearance - py) / t);
      }
      if (lift <= 0.01) break;
      if (lift <= 18) { out.y += lift; break; }
      out.lerp(target, 0.25); // severe blockage: get closer instead of sky-high
    }
    out.y = Math.max(out.y, this.groundAt(out.x, out.z) + 1.1);
    return out;
  }

  // ---------------- camera ----------------
  updateCamera(dt: number) {
    const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    if (this.state === "title" && this.demoActive) {
      // Cinematic attract cameras, keyed to the demo phase. Gameplay happens
      // low over the surface, so the demo cameras stay low too:
      //  - strafe / low pass: ground tracking shot beside the target, looking
      //    back as the lifter dives past (action fills the frame)
      //  - climb / missile: wide three-quarter chase
      //  - transit / takeoff / landing: close chase from behind-right
      const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3().crossVectors(fwdH, new THREE.Vector3(0, 1, 0));
      let desired: THREE.Vector3;
      let look: THREE.Vector3;
      let rate: number;
      if (this.demoState === "engage") {
        const t = this.enemies.find((e) => e.kind === "sower") ?? this.enemies[0];
        const anchor = t ? t.group.position.clone() : this.pos.clone();
        desired = anchor.clone().addScaledVector(fwdH, -10).addScaledVector(right, 11);
        desired.y = Math.max(this.groundAt(desired.x, desired.z) + 2.6, Math.min(desired.y, anchor.y + 2.5));
        look = this.pos.clone().lerp(anchor, 0.3);
        rate = 3.2;
      } else if (this.demoState === "return") {
        desired = this.pos.clone().addScaledVector(fwdH, -19).addScaledVector(right, 8).add(new THREE.Vector3(0, 6.5, 0));
        look = this.pos.clone().addScaledVector(fwdH, 8);
        rate = 3;
      } else if (this.demoState === "recover") {
        // Close, low, urgent chase during the terrain-avoidance pull-up.
        desired = this.pos.clone().addScaledVector(fwdH, -9).addScaledVector(right, 3).add(new THREE.Vector3(0, 2.2, 0));
        look = this.pos.clone().addScaledVector(fwdH, 9);
        rate = 5;
      } else {
        desired = this.pos.clone().addScaledVector(fwdH, -10).addScaledVector(right, 4).add(new THREE.Vector3(0, 3, 0));
        look = this.pos.clone().addScaledVector(fwdH, 7).add(new THREE.Vector3(0, 0.5, 0));
        rate = 4.5;
      }
      desired = this.clearCameraLOS(desired, this.pos);
      this.camPos.lerp(desired, Math.min(1, dt * rate));
      this.camPos.copy(this.clearCameraLOS(this.camPos, this.pos));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(look);
      return;
    }
    if (this.state === "title" || this.state === "gameover") {
      // Fallback orbit (game-over screen dressing).
      const t = this.elapsed * 0.06;
      const desired = this.pos.clone().add(new THREE.Vector3(Math.cos(t) * 21, 8, Math.sin(t) * 21));
      this.camPos.lerp(desired, Math.min(1, dt * 1.2));
      this.camPos.copy(this.clearCameraLOS(this.camPos, this.pos));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.pos.clone().add(new THREE.Vector3(0, 1, 0)));
      return;
    }
    const back = fwdH.clone().multiplyScalar(-9.5);
    let desired = this.pos.clone().add(back).add(new THREE.Vector3(0, 3.8, 0));
    const minY = this.groundAt(this.pos.x, this.pos.z) + 1.4;
    desired.y = Math.max(desired.y, minY);
    desired = this.clearCameraLOS(desired, this.pos);
    this.camPos.lerp(desired, Math.min(1, dt * 5));
    this.camPos.y = Math.max(this.camPos.y, this.groundAt(this.camPos.x, this.camPos.z) + 1.2);
    this.camPos.copy(this.clearCameraLOS(this.camPos, this.pos));
    this.camera.position.copy(this.camPos);
    const aim = this.pos.clone().addScaledVector(fwdH, 9).add(new THREE.Vector3(0, -1 - this.pitch * 3, 0));
    this.camera.lookAt(aim);
    const spd = this.vel.length();
    const targetFov = clamp(62 + spd * 0.22, 62, 80);
    if (Math.abs(this.camera.fov - targetFov) > 0.15) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 3);
      this.camera.updateProjectionMatrix();
    }
    // Stars fade in with altitude.
    const sm = this.stars.material as THREE.PointsMaterial;
    sm.opacity = clamp((this.camera.position.y - 55) / 60, 0, 0.9);
  }

  // ---------------- HUD ----------------
  showMessage(text: string, dur = 2.2) {
    const el = $("message");
    el.textContent = text;
    el.classList.add("show");
    this.messageT = dur;
  }
  updateHud() {
    const score = $("score");
    score.textContent = fmtInt(this.score);
    score.classList.toggle("negative", this.score < 0);
    $("lives").textContent = "▲".repeat(Math.max(0, this.lives));
    $("missiles").textContent = String(this.missiles);
    $("pulse-row").style.display = this.bombsEnabled() ? "" : "none";
    $("bombs").textContent = String(this.bombs);
    const pips = (stock: number, floor: number) => {
      let s = "";
      const n = Math.max(floor, stock);
      for (let i = 0; i < n; i++) s += `<span class="pip${i < stock ? " full" : ""}"></span>`;
      return s;
    };
    $("missile-pips").innerHTML = pips(this.missiles, 3);
    $("bomb-pips").innerHTML = pips(this.bombs, 2);
    $("weapon-hint").textContent = this.bombsEnabled() ? "MBTN / SHIFT · SPACE" : "MBTN / SHIFT";
    $("wave-num").textContent = String(this.wave);
    const hostiles = this.spawnQueue.length + this.enemies.filter((e) => e.required).length;
    $("hostiles").textContent = String(hostiles);
    const frac = this.world ? this.world.infectedFraction() : 0;
    $("infection-pct").textContent = Math.round(frac * 100) + "%";
    $("infection-pct").style.color = frac > 0.66 ? "#ff5a4e" : frac > 0.33 ? "#ffb340" : "";
    $("altitude").textContent = Math.round(Math.max(0, this.pos.y - this.groundAt(this.pos.x, this.pos.z))) + "m";
    $("speed").textContent = String(Math.round(this.vel.length()));
    const fill = $("fuel-fill");
    fill.style.width = clamp(this.fuel, 0, 100) + "%";
    fill.classList.toggle("low", this.fuel < 25);
    $("radar-mode").textContent = this.radarZoom ? "LOCAL" : "ISLAND";

    // Pitch ladder (landing instrument): visible when low and airborne.
    const aglNow = Math.max(0, this.pos.y - this.groundAt(this.pos.x, this.pos.z));
    const playing = this.state === "playing" && !this.dead;
    const tol = this.preset().landingTol;
    const ladder = $("pitch-ladder");
    const showLadder = playing && aglNow < 38 && !this.grounded;
    ladder.classList.toggle("hidden", !showLadder);
    if (showLadder) {
      const tolHalf = (tol / MAX_TILT) * 50; // % of half-track
      const tolEl = $("ladder-tol");
      tolEl.style.left = `${50 - tolHalf}%`;
      tolEl.style.width = `${tolHalf * 2}%`;
      const tickPos = clamp(50 + (this.pitch / MAX_TILT) * 50, 0, 100);
      $("ladder-tick").style.left = `${tickPos}%`;
      const label = $("ladder-label");
      const level = Math.abs(this.pitch) < tol;
      label.textContent = level ? "LEVEL" : this.pitch > 0 ? "NOSE DOWN" : "NOSE UP";
      label.className = level ? "level" : "";
      const vs = $("ladder-vs");
      vs.textContent = `VS ${this.vel.y >= 0 ? "+" : ""}${this.vel.y.toFixed(1)} m/s`;
      vs.classList.toggle("danger", this.vel.y < -5.5);
    }

    // Pad navigator: shown when fuel runs low (or always useful when airborne).
    const padNav = $("pad-nav");
    const showPad = playing && !this.grounded && this.fuel < 45;
    padNav.classList.toggle("hidden", !showPad);
    if (showPad) {
      const dx = this.world.padPos.x - this.pos.x;
      const dz = this.world.padPos.z - this.pos.z;
      $("pad-dist").textContent = Math.round(Math.hypot(dx, dz)) + "m";
      const fwdH = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3().crossVectors(fwdH, new THREE.Vector3(0, 1, 0));
      const toPad = new THREE.Vector3(dx, 0, dz).normalize();
      const rel = Math.atan2(toPad.dot(right), toPad.dot(fwdH));
      $("pad-arrow").style.transform = `rotate(${Math.round((rel * 180) / Math.PI)}deg)`;
    }

    // Seeker lock bracket. (The cannon impact marker is updated separately
    // in updateAimMarker, after the camera moves.)
    const bracket = $("lock-bracket");
    const target = playing ? this.pickTarget() : null;
    if (target) {
      const v = target.group.position.clone().project(this.camera);
      if (v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05) {
        bracket.classList.remove("hidden");
        bracket.style.left = `${(v.x * 0.5 + 0.5) * 100}%`;
        bracket.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`;
      } else bracket.classList.add("hidden");
    } else bracket.classList.add("hidden");
  }

  updateHint() {
    const hint = $("hint");
    if (this.state !== "playing") { hint.classList.add("hidden"); return; }
    if (this.grounded && this.onPad && !this.dead) {
      let t = "";
      if (this.fuel < 99) t = "Refuelling" + (this.missiles < 3 ? " + rearming Seekers…" : "…");
      else if (this.missiles < 3) t = "Rearming Seekers…";
      else if (this.bombsEnabled() && this.bombs < 2) t = "Rearming Pulse bombs…";
      if (t) { hint.textContent = t; hint.classList.remove("hidden"); return; }
    }
    const trained = settings.trained;
    let text = "";
    if (!trained) {
      if (this.dead) text = "That one hurt. The pad is safe — take off gently, level first.";
      else if (this.grounded && this.onPad) text = this.fuel < 99 ? "Refuelling… Hold LMB to take off again" : "Hold LEFT MOUSE to thrust and take off · mouse up = nose down";
      else if (this.waveTime < 6) text = "Mouse up tilts nose-down, mouse down levels out · thin and gentle wins";
      else if (this.fuel < 35) text = "Fuel is low — head for the pad beacon and land LEVEL";
      else if (this.enemies.some((e) => e.kind === "sower")) text = "Kill the Sowers first — they're painting the island red!";
      else if (this.enemies.some((e) => e.kind === "duster")) text = "That Duster drops spore canisters — a Seeker missile works wonders";
      else if (this.spawnQueue.length) text = "Check your scanner (top-left) to hunt the rest";
    } else if (this.fuel < 18 && !this.grounded) {
      text = "FUEL LOW — pad beacon, land level!";
    }
    if (text) { hint.textContent = text; hint.classList.remove("hidden"); }
    else hint.classList.add("hidden");
  }

  /**
   * Cannon impact marker: marches the nose ray to the terrain and marks the
   * actual strike point on screen. Replaces the old static nose pip, which
   * sat on the ship model under the chase camera and meant nothing.
   * Forgiving/Training only; hidden grounded, aiming at sky, or off-screen.
   */
  updateAimMarker() {
    const el = $("aim-marker");
    if (settings.preset === "original" || this.dead || this.grounded) { el.classList.add("hidden"); return; }
    const fwd = this.craftForward();
    const origin = this.pos.clone().addScaledVector(fwd, 3.8);
    let hit: THREE.Vector3 | null = null;
    for (let d = 4; d <= 220; d += 3) {
      const p = origin.clone().addScaledVector(fwd, d);
      if (p.y <= this.groundAt(p.x, p.z) + 0.3) { hit = p; break; }
      if (p.y > 190) break;
    }
    if (!hit) { el.classList.add("hidden"); return; }
    this.camera.updateMatrixWorld();
    const v = hit.clone().project(this.camera);
    if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) { el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    el.style.left = `${(v.x * 0.5 + 0.5) * 100}%`;
    el.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`;
  }

  drawRadar() {
    const cv = $("radar") as HTMLCanvasElement;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const S = cv.width;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, S, S);
    const zoom = this.radarZoom && this.state === "playing";
    const viewSize = zoom ? 175 : WORLD_SIZE;
    const scale = S / viewSize;
    const cx = zoom ? this.pos.x : 0, cz = zoom ? this.pos.z : 0;
    const px = (wx: number) => S / 2 + (wx - cx) * scale;
    const py = (wz: number) => S / 2 + (wz - cz) * scale;
    const cellPx = Math.max(1, (WORLD_SIZE / 64) * scale);

    for (let cz2 = 0; cz2 < 64; cz2++) for (let cx2 = 0; cx2 < 64; cx2++) {
      const wx = -HALF + (cx2 + 0.5) * 8, wz = -HALF + (cz2 + 0.5) * 8;
      const sx = px(wx), sy = py(wz);
      if (sx < -cellPx || sy < -cellPx || sx > S + cellPx || sy > S + cellPx) continue;
      if (!this.world.radarCovered(wx, wz)) { ctx.fillStyle = "#050505"; }
      else {
        const cell = cz2 * 64 + cx2;
        if (!this.world.cellIsLand(cell)) ctx.fillStyle = "#1d5f8a";
        else {
          const f = this.world.infection[cell];
          if (f < 0.12) ctx.fillStyle = "#4c8f43";
          else if (f < 0.45) ctx.fillStyle = "#96602f";
          else ctx.fillStyle = "#c22a1c";
        }
      }
      ctx.fillRect(sx - cellPx / 2, sy - cellPx / 2, cellPx + 0.6, cellPx + 0.6);
    }

    // Towers.
    ctx.fillStyle = "#e8f4ff";
    for (const t of this.world.towers) if (t.alive) ctx.fillRect(px(t.pos.x) - 1.5, py(t.pos.z) - 1.5, 3, 3);
    // Pad.
    const pulse = 0.6 + 0.4 * Math.sin(this.elapsed * 5);
    ctx.fillStyle = `rgba(126,224,255,${pulse})`;
    ctx.fillRect(px(this.world.padPos.x) - 3, py(this.world.padPos.z) - 3, 6, 6);
    // Enemies (Mireling never shows — by design).
    const colors: Record<EnemyKind, string> = {
      sower: "#ff5340", duster: "#ff9a3c", skimmer: "#ffd75e", dart: "#ff7a5e",
      interceptor: "#d8b0ff", lure: "#ff5ad2", mireling: "#000",
    };
    for (const e of this.enemies) {
      if (e.kind === "mireling") continue;
      if (!this.world.radarCovered(e.group.position.x, e.group.position.z)) continue;
      ctx.fillStyle = e.blighted ? "#ff5ad2" : colors[e.kind];
      const r = e.kind === "duster" || e.kind === "lure" ? 3 : 2;
      ctx.fillRect(px(e.group.position.x) - r / 2, py(e.group.position.z) - r / 2, r, r);
    }
    // Player wedge.
    if (!this.dead) {
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const x = px(this.pos.x), y = py(this.pos.z);
      const ang = Math.atan2(fz, fx);
      ctx.save();
      ctx.translate(x, y); ctx.rotate(ang);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(6, 0); ctx.lineTo(-4, -4); ctx.lineTo(-4, 4); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (zoom) {
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.strokeRect(0.5, 0.5, S - 1, S - 1);
    }
  }

  // ---------------- main loop ----------------
  frame() {
    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += rawDt;

    // Adaptive quality: sustained <45 fps in a visible tab → step pixel ratio
    // down (2 → 1.5 → 1.25 → 1), then reduce particle counts. Retro mode is
    // already a fixed 640×480 buffer, so only particles adapt there.
    if (this.state === "playing" && document.visibilityState === "visible") {
      this.fpsEma = this.fpsEma * 0.95 + rawDt * 1000 * 0.05;
      this.adaptT -= rawDt;
      if (this.adaptT <= 0) {
        this.adaptT = 2;
        if (this.fpsEma > 22) {
          const next = this.pixelRatioCap > 1.5 ? 1.5 : this.pixelRatioCap > 1.25 ? 1.25 : this.pixelRatioCap > 1 ? 1 : 0;
          if (!settings.retro && next > 0) {
            this.pixelRatioCap = next;
            this.onResize();
          } else if (this.particleScale === 1) this.particleScale = 0.6;
          else if (this.particleScale === 0.6) this.particleScale = 0.35;
        }
      }
    }

    if (this.messageT > 0) {
      this.messageT -= rawDt;
      if (this.messageT <= 0) $("message").classList.remove("show");
    }

    this.world.update(rawDt);
    this.updateParticles(rawDt);

    if (this.state === "title") {
      this.updateAttract(rawDt);
      this.stepPlayer(rawDt, true);
      this.updateEnemies(rawDt);
      this.updateBullets(rawDt);
      this.updateMissiles(rawDt);
    } else if (this.state === "playing") {
      // Two fixed substeps for stable landing feel.
      const sub = 2;
      for (let i = 0; i < sub; i++) {
        const dt = rawDt / sub;
        this.stepPlayer(dt, false);
        this.updateEnemies(dt);
        this.updateBullets(dt);
        this.updateMissiles(dt);
      }
      this.waveTime += rawDt;
      this.respawnCheck(rawDt);

      // Periodic world checks.
      this.mutationT -= rawDt;
      if (this.mutationT <= 0) {
        this.mutationT = 0.5;
        const n = this.world.updateMutations();
        if (n > 0) this.showMessage("THE WOODS ARE MUTATING — BLIGHTED ENEMIES BREED THERE!", 2.2);
      }
      this.infectCheckT -= rawDt;
      if (this.infectCheckT <= 0) {
        this.infectCheckT = 0.3;
        if (this.world.infectedFraction() >= 0.995 && this.waveActive) {
          this.waveActive = false;
          this.gameOver("infection");
        }
      }
      // Wave clear?
      if (this.waveActive && this.waveTime > 2.5 && this.spawnQueue.length === 0 &&
          !this.enemies.some((e) => e.required) && !this.dead) {
        this.waveActive = false;
        this.waveCleared();
      }
      this.radarT -= rawDt;
      if (this.radarT <= 0) { this.radarT = 0.07; this.drawRadar(); }
      this.updateHud();
      this.updateHint();
      $("lock-hint").classList.toggle("hidden", !(this.state === "playing" && !this.locked && !this.dead));

      // Altitude dust streaks when high and moving fast.
      if (this.pos.y - this.groundAt(this.pos.x, this.pos.z) > 35 && this.vel.length() > 12 && Math.random() < 0.5) {
        const p = this.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 26, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 26));
        this.spawnParticle(p.x, p.y, p.z, -this.vel.x * 0.25, 0, -this.vel.z * 0.25, 0.5, new THREE.Color("#dfe9f2"), 0, 0.5, "generic");
      }
    } else if (this.state === "paused") {
      this.audio.setThrust(0);
    } else {
      // tally / gameover: world keeps breathing behind the panel.
    }

    this.updateCamera(rawDt);
    if (this.state === "playing") this.updateAimMarker();
    this.renderer.render(this.scene, this.camera);
  }
}

const game = new Game();
(window as unknown as { __redspore?: Game }).__redspore = game; // debug/automation handle
