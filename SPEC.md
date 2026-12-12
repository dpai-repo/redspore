# REDSPORE — Original-Named Homage: Design & Technical Specification

| | |
|---|---|
| **Product title (decided, §14)** | **REDSPORE** (original name; provisional pending a final availability check before public release. Internal package codename: `redspore-web`.) |
| **Nature of project** | Original-named, **non-commercial homage** inspired by classic 1987 Archimedes-era 3D flight games. **No monetisation** — no paid download, ads, subscriptions, in-app purchases, or merchandise. Free browser release only. |
| **Inspiration (internal reference only — not product branding)** | *Zarch* (1987), David Braben, Acorn Archimedes / Superior Software; ports as *Virus* (1988); precursor demo *Lander*. These names must not be used as the product title or branding (§14). |
| **Platform** | Desktop web browser, MVP. Mobile/touch is a stretch goal (§11). |
| **Mode** | Single-player, endless escalating waves. No multiplayer, no backend. |
| **Status** | **Approved for implementation** — all §13 decisions locked (naming/IP plus items 1–6). |

---

## 1. Vision and design pillars

REDSPORE is an original-named homage in the spirit of the 1987 Archimedes
original — not a port, remake-branding, or reuse of its assets: a single
downward thruster, gravity, fuel anxiety, and brutally sensitive mouse
piloting, rebuilt with modern web tech, a tutorialised onboarding path,
and tunable difficulty so a first-time player can get airborne in under
a minute instead of exploding on the pad.

1. **Flight is the game.** Tilting, thrusting and landing must feel like
   the classic first; shooting second. If the ship doesn't fight you a
   little, it isn't REDSPORE.
2. **Defend, don't just shoot.** Time pressure comes from the virus
   spreading on the ground, not a timer. Every second spent duelling a
   Fighter is land turning red.
3. **The landscape is a system.** Terrain, infection, trees, radar towers
   and the minimap all interact. Destroyed radar towers blind you; infected
   trees upgrade enemies.
4. **Readable at speed.** Vertical blob shadows, the radar/minimap and
   colour-state terrain must tell the player where enemies are when the
   craft itself is off-screen — as in the original.
5. **Authentic look, modern plumbing.** Flat-shaded, light-sourced low-poly
   with distance cueing and a patchwork-quilt landscape; none of the
   original's hardware limits (256-colour Mode 13, bin-sorted polygons)
   need to be recreated literally.

### Non-goals (MVP)
- Emulation of the original binary, asset ripping, or pixel-exact palette/renderer.
- **Any monetisation whatsoever** — no paid download, ads, subscriptions,
  in-app purchases, sponsorships, or merchandise (§14, decided).
- Multiplayer, leaderboards server, accounts, microtransactions.
- Campaign story missions, cutscenes, or a level *editor* (seeded endless is enough).
- Touch controls (see §11 stretch) and VR.

## 2. Core loop

```
Take off from pad  →  hunt Seeders before they paint the island red
→  fight off escalating support craft  →  land level on the pad to refuel
→  destroy every required enemy = wave clear
→  bonus for % land still uninfected  →  harder wave
→  every 4 waves: new island, less land, more water  →  repeat until death
```

Death = run over (lives exhausted). Lives are re-earned by score
(§6.4). There is no win screen; score and waves-survived are the result.

## 3. Player craft — flight model (the heart of the game)

### 3.1 Model, faithfully
- **One thruster**, mounted underneath, pointing along the craft's local
  "down". Thrust accelerates the craft along that down-axis only.
  - Upright + thrust = straight up. Tilt nose-down + thrust = forward/down.
- **Pitch and yaw only. No roll** (as the original). The camera up-vector
  stays world-up, so the horizon never rolls — pitch is relative to heading.
- **Gravity always on**, fixed-step integration (§9.3). Coasting = falling.
- **Flight ceiling**: above ceiling altitude the thruster will not fire
  (gravity still pulls). Braben's anti-camping rule; keep it.
- **Overtilt hazard**: past ~75° tilt the craft can go inverted, where
  thrust pushes it *down*. Recovery = level out before trusting thrust.
- **One hit kills** in Original difficulty (§6.3 adjusts this).

### 3.2 Input model (mouse-primary, faithful)
The original used *absolute* mouse position relative to screen centre as
the tilt command. On the modern web this maps to Pointer Lock as a
virtual stick:

- Mouse motion integrates into a clamped virtual stick `stickX, stickY ∈ [-1, 1]`.
- `stickY` → target pitch (nose-down positive), `stickX` → yaw rate
  (turning left/right about the vertical axis, like a helicopter pedal turn).
- **Tilt persists** when the mouse stops — stick stays where you left it.
  Returning the stick to centre levels the craft. This persistence is the
  *Zarch* feel; do not auto-centre by default.
- Sensitivity (DPI-normalised, slider 0.3×–3×), Y-inversion, and an
  optional "auto-level spring" accessibility toggle (off in Original).
- While seated on the pad, mouse movement is ignored for tilt until
  first thrust (fixes the original's explode-on-takeoff bug — the
  *Virus* port's fix; adopt it).

### 3.3 Controls (default mapping, all remappable)

| Input | Action |
|---|---|
| Mouse move (Pointer Lock) | Pitch / yaw stick (§3.2) |
| **Hold LMB** | Thrust |
| **Hold RMB** | Autocannon (nose-mounted, §6.1) |
| **MMB or `Shift`** | Launch smart missile |
| **`Space` or `Ctrl`** | Release smart bomb |
| `W A S D` / arrows | Keyboard fallback stick (rate-based tilt; release holds attitude unless auto-level on) |
| `Ctrl` toggle *or* key `Tab` | Radar zoom (whole island ↔ local) |
| `P` / `Esc` | Pause (Esc also exits Pointer Lock) |
| `M` | Mute |

Pointer Lock caveats to handle: re-lock on click after Esc, graceful
fallback to non-locked absolute-position mouse if lock is denied, and
disable context menu on RMB. Gamepad (left stick = pitch/yaw, RT = thrust,
RB = fire, LB = missile) is a post-MVP stretch using the same stick model.

### 3.4 Fuel and landing
- Fuel drains only while thrusting; gauge in HUD (§7).
- **Refuel only on the launch pad**, landed: within pad radius,
  below max landing vertical+horizontal speed, and tilt within tolerance
  of the pad normal (Original ≈ 3°, assist modes looser). While
  refuelling the craft is stationary and fully vulnerable — faithful.
- Landing too fast / too tilted / on terrain = crash explosion.
- Running out of fuel airborne = gliding fall = crash (unless you reach the pad).
- Enemy hits also occasionally vent fuel in later waves (tuning knob, §8).

### 3.5 Camera
Third-person chase: camera behind and above the craft relative to
*heading* (not pitch), smoothed ( critically-damped lerp), FOV widens
slightly with speed. Ground visibility matters more than drama: default
offset keeps terrain + blob shadow readable below. No cockpit view in MVP.
Radar-zoom view (§7) is the second camera context.

## 4. World — the island

### 4.1 Generation (seeded, deterministic)
- Finite island, square world (start: 512 m × 512 m), bounded edges —
  flying past the edge turns you back / out-of-bounds warning, no wrap.
- Heightmap from a sum of pseudorandom sine waves (Braben's original
  method), seeded per island: `h(x,z) = Σ Aᵢ·sin(kᵢ·(x·cosθᵢ + z·sinθᵢ) + φᵢ)`
  over a small set of octaves, then shaped by a radial falloff so the
  island has coasts. Separate RNG streams for world/AI/cosmetic particles
  so replays and tests stay deterministic (§9.3).
- **Water level** rises (relative land shrinks) each new island: tuning
  knob `landRatio`: island 1 ≈ 70% land → −5% per island, floor 35%.
- Patchwork field tinting: each terrain tile gets a field colour
  (greens/browns/yellows) baked as vertex/AO tint under the height,
  giving the quilt look. Water = animated plane with the original's
  graduated-depth tinting approximated by shore-distance colour.

### 4.2 Scenery (all flat-shaded polygons, instanced)
- **Trees** scattered on land; **houses/buildings** in small clusters.
  Both are destructible scenery in the original spirit, and both mutate
  under infection (§5.2). Shooting them is allowed but scores 0 and
  wastes −1/pt rounds (§6.4).
- **Radar towers**: evenly spaced rotating scanners (§7.2). Destructible
  (by stray player fire — there's no friendly-fire immunity; that's the point).
- **Launch pad**: fixed on flat-shrunk terrain near island centre-ish,
  marked on radar, with perimeter lights and a subtle beacon column
  visible at altitude (accessibility aid; modern addition, toggleable).
- **Blob shadows**: every flying craft projects a vertical dark decal
  onto terrain height below it — the original's key gameplay cue for
  tracking off-screen enemies. Not a dynamic shadow map (fast, faithful).

### 4.3 Infection grid
- World divided into cells aligned with terrain tiles (start: 64×64 cells).
- Per-cell state `infection 0..1`; colour = lerp(fieldTint → brown → red)
  by thresholds; water cells can't be infected (virus pools harmlessly).
- Bonus % uninfected = land cells below infection threshold / all land cells.

## 5. Enemies and virus

Wave = a data-driven spawn table (§8). All eight original types; the
Attractor and Fish follow the *Virus* port (both are now canonical).

| Enemy | Behaviour | Threat | HP | Notes |
|---|---|---|---|---|
| **Seeder** | Slow, low, predictable wander; continuously emits red virus particles; must be fought low (Braben: "Seeders land — you have to come quite low to shoot them") | Infects land | 1 | Priority target #1. No weapon. |
| **Bomber** (wave 2+) | Fast, high, fixed straight path across the island; drops virus canisters on parachutes in profusion | Massive infection | 2–3 | Cannon hard to bear at matched speed — missile/bomb intended counter. No weapon. |
| **Drone** | Random patrol; shoots at player and ground | Harassment | 1 | Feeds Mutant upgrade (§5.2). |
| **Pest** | Small, fast; kamikaze dive or point-blank fire | Collision | 1 | The annoying one. |
| **Fighter** | Aggressive pursuit of player, rapid fire | Primary air threat | 2 (shield) | Can out-turn missiles. |
| **Mutant** | Drone/Fighter that has absorbed a mutated tree | Escalated drone | 2 | Faster, higher fire rate/accuracy (§5.2). |
| **Attractor** (rare, late waves) | Tractor beam pulls player toward it and drains fuel; lightning strikes ground | Control/fuel denial | 3 | *Virus* port addition; keep rare. Counter: break beam line-of-sight / range. |
| **Fish / sea monster** | Secret; patrols water randomly, surfaces periodically | None | 1 | Not on radar, not required for wave clear. Killing = bonus points + a puff of virus. The original's "rare random event" (Superior playtest suggestion). |

Enemy AI: simple state machines (spawn → patrol/pursue → attack → evade),
steering behaviours, no pathfinding needed over open terrain. Ground-
collision avoidance except Seeders/Pests by design. Cap concurrent
airborne enemies (≈12) for perf and fairness; spawn queue feeds the rest.

### 5.1 Virus mechanics
- Seeder emission and Bomber canisters spawn virus particles (visual)
  that on landing add infection to nearby cells and tint terrain.
- Infection is permanent within a wave island — no cure mechanic
  (faithful). New island resets it.
- If infection reaches 100% of land before wave clear: **game over**
  (modern clarity on an implied original rule — flag in §13).

### 5.2 Mutation chain (a signature system — keep)
1. Virus lands near trees/houses → they **mutate** (colour/shape change).
2. A Drone that shoots / flies through a mutated tree **mutates**:
   speed ↑, fire rate ↑, accuracy ↑, becomes a Mutant.
3. Player counter-play: kill Seeders early, and Drones loitering over
   heavily infected woods.

## 6. Weapons, damage, score

### 6.1 Autocannon
Nose-mounted, fires along craft forward axis (hence: to shoot ground
targets you pitch down, and thrust then pushes you down/forward — the
defining *Zarch* tension). Fast projectile pellets, modest spread,
limited range, impact particles (dust on land, splash on water).
**Every round costs 1 point** — negative scores allowed and mocked by
overflow messages ("a slug could score higher…" spirit, write original lines).

### 6.2 Smart missiles (homing)
- Start stock: 3. Launch acquires nearest enemy in a forward cone
  (fall back to nearest on radar), turn-rate-limited homing — agile
  Fighters can out-manoeuvre them. Trail particles + smoke.
- **+1 missile with each extra life.**

### 6.3 Smart bombs
- Short-range proximity pulse (the *Zarch* original; the *Virus* port
  dropped them — include behind the fidelity toggle, default ON in
  Original difficulty, OFF in Forgiving).
- Very limited radius; destroys enemies within it. Start stock: 2.
- **+1 bomb with each extra life.**

### 6.4 Score and lives
- Kills: Seeder 100, Drone 50, Pest 75, Bomber 250, Fighter 150,
  Mutant 200, Attractor 400, Fish 500 (starting values, tune in playtest).
- Per-shot: −1. Scenery hits: 0.
- Wave-clear bonus: uninfected % × scale (e.g. ×10 pts per %).
- Extra life every 5,000 points (original rule), each awarding
  +1 missile and +1 bomb. Start lives: 4 (displayed as craft icons).
- Damage: Original = 1 hit death. Forgiving = 3-hit shield with
  i-frames and shield-flash. Training = Above plus auto-level assist.

### 6.5 Difficulty presets (one content set, three feels)

| Preset | Gravity | Player HP | Auto-level | Smart bombs | Intended player |
|---|---|---|---|---|---|
| **Original** | ×1.0, +step per §8 | 1 | Off | On | Veterans, purists |
| **Forgiving** (≈*Virus* port) | ×0.85 | 3 | Off | Off | Default for new players |
| **Training** | ×0.7 | 3 | On (gentle) | On | First-time / onboarding wave |

Gravity/fuel/tilt tolerances are preset multipliers over one tuned base.

## 7. HUD, radar, screens, audio

### 7.1 HUD (DOM overlay over WebGL canvas, original layout first)
- **Top-left: radar screen** (§7.2). **Top-right:** score (can go
  negative, arcade-style pop when a kill lands), lives icons.
- **Bottom:** fuel gauge (segmented bar, flashes + beep < 25%),
  missile/bomb counts with icons, altitude + vertical-speed mini-readout,
  wave number and enemies-remaining counter.
- Centre messages: wave banners, warnings ("FUEL LOW", "RADAR SECTOR LOST"),
  witty failure lines. All text original-written, system/arcade font stack.
- No crosshair: the cannon fires where the nose points; a subtle
  nose-direction pip is allowed in Training only.

### 7.2 Radar / scanner
- Whole-island minimap (canvas 2D, updated ~15 Hz): green = clean,
  brown/red = infected, blue = water, black = blind sector.
- Blips: player (heading wedge), enemies (type-coloured dots), pad (fixed icon).
- **Blind sectors**: radar is provided by the towers (§4.2). Each tower
  covers a radius; a destroyed tower permanently blacks out its sector —
  terrain colour stays, but no enemy blips or infection updates there.
  This is a core pressure system, not decoration.
- Zoom toggle (`Tab`/`Ctrl`): island ↔ local area around player.
- Fish never appears (faithful).

### 7.3 Screens & flow
Attract/demo (autopilot flies the island — the original's demo, and a
great onboarding showreel) → Title (Play / How to Fly / Settings /
High Scores) → Training prompt (first run) → wave intro banner →
play → pause overlay → wave-clear tally (kills, shots fired, accuracy,
% uninfected, bonus) → next wave … → game over (final score, wave,
accuracy, high-score entry) → title.
High scores: local top-10 with 3-letter initials, `localStorage` only.

### 7.4 Onboarding (fixing the original's worst sin, carefully)
60-second scripted training on wave 0 (no enemies): prompts teach
level-off → thrust → tilt forward → brake tilt → land level → refuel.
First live wave: 2 Seeders, 1 Drone, Forgiving preset auto-applied,
then player-chosen preset locked in. Failures give specific hints once
("You hit the ground tilted — level out before landing"), then humour.

### 7.5 Audio (all synthesized, Web Audio — zero audio assets)
Thrust roar (filtered noise, gain ∝ thrust), autocannon ticks,
explosions (noise burst + sub thump), missile launch/warning lock tone,
attractor hum + beam crackle, low-fuel beeper, wave-clear jingle,
altitude wind/dust whoosh. Master mute (`M`) + volume slider.
Visual equivalents for critical cues (fuel flash, lock tone icon) for muted play.

## 8. Waves and progression (data-driven)

Waves defined in JSON (`waves.json`), generated by formula + hand-tuned
early waves. Starting shape (tune after flight-feel prototype):

| Wave | Seeders | Bombers | Drones | Pests | Fighters | Mutants* | Attractor | Gravity × | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 3 | 0 | 1 | 0 | 0 | — | 0 | 1.00 | teach Seeders |
| 2 | 3 | 1 | 2 | 1 | 0 | — | 0 | 1.00 | Bomber intro |
| 3 | 4 | 1 | 2 | 2 | 1 | emerges | 0 | 1.05 | gravity step (orig: wakes 3,5,7) |
| 4 | 4 | 1 | 3 | 2 | 1 | emerges | 0 | 1.05 | → new island after clear |
| 5+ | +formula | | | | | | rare | steps at 3,5,7,9… | island landRatio drops |

\*Mutants emerge from play (§5.2), never directly spawned in early waves.
Counts scale sub-linearly; concurrency cap §5. Wave clear = all
*required* enemies destroyed (Fish excluded). After every 4 waves:
new island seed, landRatio −5%, infection reset, score/lives/munitions carry.

## 9. Technical design (web)

### 9.1 Stack (recommended)
- **TypeScript + Vite** static build, deploy anywhere static (GitHub Pages / Cloudflare Pages).
- **Three.js (WebGL2)** for rendering. Rationale: fast to ship, flat-shading
  and instancing built in, huge debugging ecosystem. Custom shaders only
  for water/sky/quantised-lighting flair if time allows.
- **No physics engine** — custom fixed-step integrator (scope is small;
  determinism matters more than generality).
- **No backend.** `localStorage`: settings, keybinds, high scores, preset.
- UI/HUD: DOM + CSS over canvas; radar as 2D `<canvas>`. (DOM HUD = free
  accessibility, remapping UI, and crisp text; perf is fine at this scale.)

### 9.2 Module map (mirroring the original's four routines, modernised)
```
src/
  main.ts            boot, game-state machine, main loop
  engine/            fixed-timestep loop, seeded RNG, pools, events
  input/             pointer-lock stick, keyboard, gamepad(stretch), remapping
  flight/            craft physics (§3), landing/refuel rules
  world/             terrain gen (§4.1), infection grid, scenery placement,
                     radar-tower coverage
  entities/          craft meshes, enemy AI state machines, projectiles,
                     missiles/bombs, fish
  fx/                particle pool (thrust, virus, explosions, splash, dust)
  render/            scene/camera, materials, blob shadows, water, sky
  hud/               DOM HUD, radar canvas, banners, tally screens
  audio/             Web Audio synth SFX (§7.5)
  data/              waves.json, tuning constants (single source of truth)
  storage.ts         settings / binds / high scores
```

### 9.3 Simulation
- Fixed timestep 120 Hz physics/AI (accumulator, render interpolates or
  just runs at display rate with substeps — decide in prototype; 120 Hz
  fixed is safest for landing feel), seeded RNG streams per subsystem.
- Object pools for projectiles, particles (≈2,000), debris — zero
  per-frame allocation in the hot loop.
- Terrain: static merged geometry in chunks (e.g. 16×16 tiles) with
  frustum culling; instanced trees/houses/towers (≤ a few hundred each).
  Recompute vertex colours only for tiles whose infection changed.

### 9.4 Rendering look (one art pipeline, two resolutions)
- Flat-shaded Lambert-ish materials; per-face colour quantised to a
  small ramp in "Retro" mode to nod to Mode 13, smooth in "Modern".
  Rendering resolution setting: Retro = 640×480 upscaled (crisp pixels),
  Modern = native. This is a resolution/post setting, **not** two assets sets.
- Distance cueing: fog matched to sky horizon colour (original darkened
  with distance; fog is the modern equivalent).
- Sky: gradient + stars at altitude (original had a starfield when high).
- Particles: thrust plume, muzzle flashes, explosions, virus motes,
  water splash, ground dust, altitude dust streaks when terrain is unseen.

### 9.5 Performance budgets
60 fps at 1080p on a mid-range laptop; < 300 draw calls; pixelRatio
capped at 2 (1.5 on low-end preset); adaptive degradation order:
resolution → particle count → scenery density. No per-frame GC churn.

## 10. Build plan (vertical slices, each shippable)

| Milestone | Delivers | Exit criterion |
|---|---|---|
| **M0 Flight prototype** | Pointer-lock stick, thrust/gravity/tilt, island terrain, pad landing, crash | Playtester can take off, fly a circuit, and land level 3× without crashing to pad-explosion nonsense; feel sign-off |
| **M1 World + virus** | Seeded islands, infection grid, Seeders only, radar w/ towers, fuel | Kill Seeders → tile colours change → wave-clear % tally correct |
| **M2 Combat** | Cannon (−1pt), missiles, bombs, full enemy roster + mutation, blob shadows, particles | Wave 3 clearable; Bomber killable by missile; Mutant emerges in play |
| **M3 Game shell** | Title/attract, training, HUD, pause, tally, lives/score, high scores, settings/rebinds, synth audio | Full run title→game-over→restart, no console errors |
| **M4 Difficulty & polish** | Presets (§6.5), tuning pass, retro/modern render modes, adaptive perf, accessibility toggles | First-time playtesters clear wave 2 on Forgiving; veterans approve Original |
| **M5 Ship** | Browser matrix QA, deploy static build, README/credits, licence/disclaimer (§14) | Chrome/Firefox/Safari desktop pass; 60 fps budget met |

## 11. Accessibility & platforms
- Remappable keys, sensitivity/invert/auto-level, colour-vision aid for
  radar (shape-coded blips + pattern hatch for infected, not colour alone),
  reduced-motion camera shake off, subtitle-style cue text.
- **Desktop-first MVP.** Touch (dual virtual sticks + buttons) and gamepad
  are post-MVP stretches; portrait phones explicitly unsupported.
- Keyboard-only play must be possible (rate-based stick) but is not the
  tuned experience — mouse remains the intended control, as 1987 intended.

## 12. Testing
- Unit (Vitest): landing/tolerance rules, infection % math, spawn-table
  scaling, extra-life thresholds, seeded-gen determinism (same seed → same island).
- Simulation tests: autopilot demo (§7.3) runs headlessly for N waves
  without NaNs/tunnelling — doubles as the attract mode.
- Playtest gates at M0 (flight feel) and M4 (difficulty/onboarding);
  metrics: time-to-first-takeoff, crashes in first 60 s, wave reached.
- Browser smoke (Playwright): load, pointer lock, pause, game-over flow.

## 13. Decisions — LOCKED (all approved)
1. **100% infection = game over — DECIDED yes** (§5.1).
2. **Smart (pulse) bombs — DECIDED:** included in Original/Training, excluded in Forgiving (§6.3).
3. **Attractor in MVP — DECIDED by design call: IN**, rare and late-wave only (wave 5+, spawn-table gated). Simple tractor-beam + fuel-drain implementation; no lightning system required in MVP. Because it is spawn-gated, it can be trimmed to zero without breaking wave progression.
4. **Default preset for first run — DECIDED: Forgiving** (§6.5).
5. **Score values & extra-life threshold — DECIDED:** 5,000 pts per extra life (per the *Virus* manual tradition); kill values per §6.4 as starting values, tuned at M2/M4 playtests.
6. **Retro render mode in MVP — DECIDED yes** (640×480 upscale; one settings toggle, §9.4).
7. **Name/IP — DECIDED:** original-named homage (**REDSPORE**), non-commercial,
   no monetisation (§14). Not a branded remake; no permission sought on the
   basis of the name, and the original titles are not used in the product.

## 14. IP, naming, and asset provenance — DECIDED: original-named, non-commercial homage
*Zarch*/*Virus* and *Lander* were created by David Braben for Acorn/
Superior Software; rights are understood to sit with the Frontier
Developments lineage. REDSPORE is therefore positioned as an
**original, non-commercial homage inspired by** those pioneering
1987 Archimedes-era 3D flight games — not a remake, port, or
derivative-branded release.

**Decided rules:**
- **Product name is original:** REDSPORE (working title, §13.7) on the
  title screen, page title/metadata, logo/favicons, package and archive
  names, and credits. Internal package codename: `redspore-web`.
- **Original titles stay out of the shipped product:** do not use
  "Zarch", "Virus", "Lander", or "Bird of Prey" as product branding,
  marketing copy, filenames, or store/page titles. They appear only in
  *internal* design documentation (like this spec, §16) as historical
  provenance for the behaviour being reimplemented.
- **No monetisation, by design:** no paid download, ads, subscriptions,
  in-app purchases, sponsorship/tie-ins, or merchandise, and no business
  model is planned. Free release in a browser only. This context
  (homage + non-commercial) is the basis on which the project proceeds;
  it is a design decision, not legal advice, and does not by itself
  grant any rights.
- **Clean-room production:** no ROMs, sprites, fonts, music, logos, box
  art, manual text, or code from the originals; all art and audio are
  generated/procured originally; mechanics and behaviours are
  reimplemented from documented descriptions (§16), not copied assets.
- **Shipped labels are original descriptive terms.** Internal spec/table
  aliases map to product-facing names as follows (generic words such as
  drone/fighter/bomber are also acceptable in copy):

  | Internal alias (this spec) | Shipped label (REDSPORE) |
  |---|---|
  | Seeder | Sower |
  | Bomber | Duster |
  | Drone | Skimmer |
  | Pest | Dart |
  | Fighter | Interceptor |
  | Mutant | Blighted (state of a Skimmer/Interceptor) |
  | Attractor | Lure |
  | Fish / sea monster | Mireling (secret) |
  | Smart missile / smart bomb | Seeker missile / pulse bomb |
  | Lander (player craft) | Warden lifter |

- **Credits line (shipped About/Credits screen):** “REDSPORE is an
  original, non-commercial homage inspired by pioneering 1987
  Archimedes-era 3D flight games. It is not affiliated with, endorsed
  by, or derived from any existing game, publisher, or rights holder.”
  All code/art/audio in REDSPORE is original.
- **Before any public release:** re-check that “REDSPORE” is not
  confusingly in use for a similar game (preliminary web search at spec
  time found no prominent standalone game with that exact title;
  candidates such as “Seedfall” and various “Blight*” titles were
  already taken/crowded and were rejected). If a clash emerges, rename
  the product — the homage intent does not depend on this title.
  This is a design note, not legal advice.

## 15. Risks
| Risk | Mitigation |
|---|---|
| Flight feel wrong → everything wrong | M0 gated on feel playtest before any content (§10) |
| Pointer Lock friction (browser prompts, Esc behaviour) | Click-to-play flow, non-locked fallback mode, clear pause messaging |
| Original difficulty repels testers | Presets + training (§6.5, §7.4); Forgiving is default |
| Motion sickness from chase camera | Tuned smoothing/FOV, reduced-motion option |
| Scope creep (touch, gamepad) | Non-goals (§1), stretch list (§11), milestone gates |
| Title clash discovered at public release | REDSPORE is provisional (§14): final availability check before release; rename product title if needed — shipped labels/credits already original |

## 16. References (behaviour verified against these, not memory)
- *Zarch* — Wikipedia (gameplay, radar, enemies, engine: sine-wave terrain,
  tile landscape, vertical shadows, particle systems).
- Amiga Computing, *Virus* review (eight enemy types, Bomber/Mutant/
  Fighter/Attractor behaviours, extra life per 5,000 pts, missile counts).
- Byte Cellar & community comparisons of *Zarch* vs *Virus* (although the
  original is mouse-only and the harder of the two; smart bombs present in
  *Zarch*, dropped in *Virus*; Fish enemy in *Virus*).
- Braben, "Zarch: The Shape of Things to Come?", *The Micro User* (Nov 1987)
  — original engineering notes (bin sorting, colour keying, four routines).
- Contemporary play reports (Stardot forums): radar zoom (`Ctrl`), Bomber
  tactics, sea-monster hunts — used for §7.2 and wave-feel calibration.
