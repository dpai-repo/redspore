# REDSPORE

An original-named, **non-commercial homage** to the pioneering 1987
Archimedes-era 3D flight games — one underside thruster, real gravity,
a creeping red spore, and a brutally sensitive mouse. Defend a finite
island from alien sowers while managing fuel, radar towers, and a
score that charges you a point for every shot.

> REDSPORE is an original work inspired by classic 1987 Archimedes-era
> 3D flight games. It is not affiliated with, endorsed by, or derived
> from any existing game, publisher, or rights holder. All code, art
> and sound are original. No monetisation, ever.

The full design specification (with the locked decisions) is in
[`SPEC.md`](SPEC.md).

## Play

```sh
npm install
npm run dev        # http://localhost:5173
```

Production build (static, deploy anywhere):

```sh
npm run build      # → dist/
npm run preview    # serve the production build
```

Desktop + mouse recommended (keyboard fallback included). Progress,
settings and high scores live in your browser's `localStorage` only —
there is no account and no server.

## How to fly

| Input | Action |
|---|---|
| Mouse (captured) | Pitch & turn — mouse up = nose down. Tilt persists; recentre to level out |
| Hold **Left mouse** | Thrust (along the craft's underside — tilt to travel) |
| Hold **Right mouse** | Cannon (−1 point per round!) |
| **Middle mouse** / **Shift** | Seeker missile (homing, limited stock) |
| **Space** | Pulse bomb (Original/Training only, short range) |
| **W A S D** | Steering fallback (hold **F** thrust, **G** fire) |
| **Tab** | Scanner zoom (island ↔ local) |
| **P** / **Esc** | Pause · **M** mute |

Land **level and slow** on the pad to refuel. If a radar tower falls,
its scanner sector goes dark. Infected woods mutate enemies into
Blighted versions. At 100% infected, the island falls.

Difficulties: **Forgiving** (default, 3-hit shield, no pulse bombs),
**Original** (one hit kills, full 1987 rules), **Training** (gentle
gravity + auto-level assist).

## Tech

- TypeScript + Vite, Three.js (WebGL2) — flat-shaded low-poly island,
  seeded sine-wave terrain, instanced scenery, pooled particles.
- Custom fixed-substep flight model; no physics engine.
- DOM HUD + canvas scanner; fully synthesized Web Audio SFX (no audio assets).
- Retro 640×480 upscale render mode or native resolution.

Layout: `src/main.ts` (game loop, flight, combat, waves, HUD),
`src/world.ts` (island generation, infection grid, scenery, radar
coverage), `src/craft.ts` (low-poly craft meshes), `src/audio.ts`
(synth SFX), `src/util.ts` (seeded RNG helpers).

## Verification performed

- `npm run build` typechecks and builds clean.
- Logic simulated headlessly in a real browser (fixed-step):
  takeoff/forward flight, gentle pad landing + refuel (20→97 fuel),
  Seeker missile kill, radar-tower destruction, virus spread, and
  wave-clear → tally flow all pass.
- Title attract-mode autopilot, title/HUD screens visually checked.

Flight *feel* and difficulty balance still want human playtesting —
that's the M0/M4 gate in `SPEC.md` §10.
