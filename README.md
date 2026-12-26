# Nightfall Ridge

A moonlit, physics-driven hill-climb odyssey. One rusty buggy, a fuel tank that never stops draining, and an endless procedural ridge that never repeats.

Built with **Vite + TypeScript + Canvas 2D** — no game engine, no art assets, no audio files. Terrain, scenery, the buggy and every sound are generated at runtime.

![Nightfall Ridge](https://img.shields.io/badge/build-vite%208-ffb347) ![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6)

> **System architecture:** for the full engineering breakdown — pipeline diagrams, module dependency graph, state machine, physics tick, WebAudio graph and delivery pipeline — see [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Quick start

```bash
npm install
npm run dev        # http://localhost:3200 (LAN accessible with --host)
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on port **3200** |
| `npm run build` | Type-check (`tsc --noEmit`) and bundle to `dist/` |
| `npm run preview` | Serve the production build on port **3200** |
| `npm run test:sim` | Compile and run the headless simulation suite (61 assertions) |

Append `?seed=1234` to the URL to pin the terrain seed for a deterministic run. Without it every run gets a fresh ridge.

---

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Gas / lean back in the air | `→` or `D` | **GAS** pedal |
| Brake / reverse / lean forward in the air | `←` or `A` | **BRAKE** pedal |
| Pause / resume · close garage | `Esc` or `P` | ❚❚ button |
| Restart run (while paused or ended) | `R` | — |
| Mute / unmute | `M` | ♪ button |
| Start · resume · ride again | `Enter` or `Space` | buttons |

**The one rule that keeps your helmet clean:** in mid-air, gas pitches the nose **up** (backflip) and brake pitches it **down** (frontflip). Hold neither and the buggy gently levels itself. Release gas before a crest and you'll land flat instead of looping out.

---

## How it plays

- **Endless terrain** — a deterministic heightfield built from layered warped sines plus 4-octave Perlin-style noise, streamed in as you drive. Every 26 m cell may add a smooth kicker or bowl; the start line is always a flat meadow so you can find your feet. Slopes are capped so nothing spikes.
- **Fuel** — drains with time *and* distance. Low fuel triggers a pulsing gauge, a warning pill and a two-tone beep. Run dry and the engine dies: you coast, dragging to a stop. Roll over a teal fuel can while coasting and you're rescued (with a fanfare) — if you stop first, the run ends.
- **Coins** — arcs of spinning gold coins hang over hills and kickers. They bank to your wallet the instant you touch them (no lost progress on a crash).
- **Stunts** — airtime is tracked on every jump. Land a full backflip or frontflip (within a short landing grace) and you earn **+40 / +120 / +240…** coins. A clean 1.3 s+ jump is a **BIG AIR** for +15. Bail and the bonus is cancelled.
- **Wipeouts** — the driver's helmet is a real hitbox. If it touches the dirt, the buggy tumbles for a beat and the run ends. No bonus for a crashed flip.
- **Out of fuel** — coast to a near-stop for a second and the run ends with an *Out of Fuel* summary.

### Upgrades

Spend coins in the Garage. Upgrades apply **instantly — even mid-run**. Every track has 8 levels; each level costs `round5(base × (level+1)^1.35)` and gives diminishing returns via `level / (level + halfPoint)` normalised so level 8 delivers 100 % of the listed bonus.

| Upgrade | Full bonus (LV 8) | Base cost | What it changes |
| --- | --- | --- | --- |
| **Engine** | Torque **+80 %**, top speed **+42 %** | 60 | `engineForce`, `maxSpeed` (with a falloff curve toward top speed) |
| **Suspension** | Travel **+55 %**, damping **+85 %** | 50 | Compression travel before the bump stop, damper force |
| **Tires** | Grip **+60 %** | 50 | Tire force ceiling `grip × normal load` — more bite off the line and on climbs |

Level 1 already gives ~28 % of the Engine bonus; the last level adds only a few percent. Progress (coins, upgrades, best distance, mute, run count) is saved to `localStorage` under `nightfall-ridge:save:v1`, debounced while driving and flushed on run end / page hide.

---

## Under the hood

```
src/
  main.ts                 app state machine, input, HUD, garage, persistence, rAF loop
  style.css               glass HUD, overlays, garage cards, responsive + touch layouts
  game/
    config.ts             TUNING object + upgrade definitions / derived stats
    terrain.ts            deterministic noise, height/slope/normal, pickups & chunk queries
    vehicle.ts            rigid-body buggy: suspension raycasts, load-split drive, tire model
    simulation.ts         fixed-step world: fuel, pickups, stunts, crash, run phases & events
    renderer.ts           Canvas 2D night scene, camera, buggy art, particles, floaters
    audio.ts              procedural WebAudio: engine note + all SFX
    storage.ts            save schema, sanitising, load/write
tools/
  sim-test.ts             headless simulation test suite
```

### Fixed-step simulation

`Simulation.advance(dtReal, input)` clamps the frame delta to 0.1 s and runs at most 8 substeps of exactly **1/60 s**, so physics is deterministic and never snowballs after a tab switch. Rendering, camera smoothing, particles and DOM HUD are free-running at display refresh. The simulation emits typed events (`coin`, `fuel`, `lowfuel`, `outoffuel`, `takeoff`, `land`, `stunt`, `crash`, `end`) that `main.ts` turns into HUD updates, audio and juice — the sim itself never touches the DOM.

### The vehicle

- Chassis: mass 190 kg, inertia 112, gravity 22 m/s², 7 collision points for roll-cage/bumper/underbody contact with penalty springs and Coulomb friction.
- Two independent wheel assemblies on anchors at ±1.04 m. Pass 1 raycasts each coilover (18 steps + bisection) and computes `N = k·compression + bumpStop − damping·vₙ`. Pass 2 splits drive torque **by normal load** (like a centre diff), so the planted rear wheel does the work and an unloaded front wheel doesn't spin away. Tire force is clamped to `±grip·N`, with rolling drag and a dead-engine drag multiplier so a stranded car actually stops.
- Brakes work even with a dead engine; reverse needs fuel. Top-speed falloff is `1 − (v/vmax)²`.
- In the air: pitch torque from gas/brake (capped near max angular speed), angular drag, and an auto-stabiliser when you're not pressing anything. Take-off angular velocity is clamped so bumps don't launch you into an instant spin.

### Tuning

Everything a designer might twist lives in `TUNING` in `src/game/config.ts`: gravity, air drag, angular drag/stabilise, take-off pitch cap, chassis mass/inertia/collision, suspension stiffness/damping/travel/bump stop, wheel radius, engine force, reverse/brake factors, grip, rolling resistance, top speed, air torque, fuel burn rates, refill amount, pickup radii, stunt thresholds and rewards, crash tumble delay. `tsconfig` type-checks it as `as const`, and `tools/sim-test.ts` exercises the real values.

### Look & sound

- **Renderer** — DPR-capped canvas. Night sky gradient, 190 twinkling stars with parallax wrap, shooting stars, a cratered moon with halo, three layers of jagged ridge silhouettes with pines and rim light, valley haze, and the terrain body with soil flecks, tufts, rocks and a three-pass glowing amber contour. The buggy is drawn procedurally (coilovers, arms, mudguards, engine, exhaust, cream stripes, bull bar, lights, roll cage, helmeted driver). Camera looks ahead in the direction of travel, lifts with vertical speed and zooms out slightly at speed and altitude. Particles and world-space floaters cover dust, exhaust, pickups, landings, stunts and crashes.
- **Audio** — `GameAudio` synthesises everything with oscillators and a shared noise buffer. The engine is two detuned oscillators through a low-pass whose pitch and filter track smoothed RPM and throttle/slip load. Coin pickups climb a six-note scale when collected in quick succession; fuel, stunts, low-fuel beeps, landings, crashes and UI clicks all have their own synth voices. Audio unlocks on the first gesture and mute persists.

### Interface

- **HUD** — fuel card (pulsing red when low, `EMPTY` when dry), distance + live best, run coins + wallet, speed ring (km/h), control hint, mute/pause buttons. Warning pills for `LOW FUEL` and `OUT OF FUEL · COASTING FOR A CAN`. Stunt popups animate in the centre.
- **Menu** — live non-advancing backdrop sim, title, best run / wallet / runs, Start, Garage, mute, control hints.
- **Garage** — three upgrade cards with inline SVG icons, level pips, effect rows (`now → next`), and buy buttons that show `can-buy` / `cant-buy` / `Maxed Out`.
- **Pause** — Resume, Restart Run, Garage, Quit to Menu. Auto-pauses when the tab is hidden.
- **End** — Wipeout or Out of Fuel title, distance with NEW BEST badge, coins earned, top speed, best air, flips landed; Ride Again, Garage, Menu.
- **Touch** — coarse-pointer devices get large GAS/BRAKE pedals, the HUD lifts above them and keyboard hints hide. Portrait and short-landscape layouts are handled.

---

## Testing

```bash
npm run test:sim
```

The headless suite compiles the pure simulation modules and runs 61 assertions across:

1. **Terrain** — determinism, smoothness, no spikes, flat start line.
2. **Vehicle** — settles on its springs, suspension/damping behaviour, load-split drive.
3. **Fuel** — low-fuel beeps, dead-engine coasting, stop-and-end, mid-coast rescue and relight.
4. **Stunts** — backflip/frontflip detection, clean-landing grace, no bonus on a crash.
5. **Crash** — head hitbox ends the run after the ~0.95 s tumble.
6. **Full run** — an autopilot drives real terrain collecting coins, cans and stunts until fuel runs out.
7. **Upgrades** — costs, diminishing returns, exact maxed multipliers, and measurable on-track effects (top speed, travel, damping, grip/slip, distance).

The front-end was additionally verified in headless Chrome at desktop, phone-portrait and phone-landscape sizes: menu, HUD, garage purchase + persistence across reload, pause/garage round-trips, wipeout and end-of-run summary, ride again, mute persistence, touch pedals and zero console errors.

---

## Deploying

### Vercel

The repo ships with `vercel.json` (framework preset `vite`, build `npm run build`, output `dist`, immutable caching for hashed assets, long-lived caching for static art, and basic security headers), so it is a zero-config import:

1. Push the repo to GitHub.
2. In Vercel choose **Add New → Project** and import the repository.
3. Keep the detected settings (Vite · `npm run build` · `dist`) and press **Deploy**.

Or from the CLI: `npx vercel` (preview) / `npx vercel --prod`. No environment variables are required.

### GitHub Pages / any static host

`npm run build` emits a self-contained `dist/` using relative asset paths (`base: "./"`), so the folder can be dropped onto any static host or sub-path.

### Before you share

- The site is live at <https://nightfall-ridge.vercel.app/>. `public/og.jpg` (1200×630) is wired into `index.html` as an absolute URL (`og:image`, `og:url`, `twitter:image`); if you attach a custom domain, update those three tags.
- Everything else — fonts, icons, manifest-free install metadata — is bundled; the page makes **zero third-party requests**.

---

## Notes

- **Fonts are self-hosted**: Cinzel (variable) and Barlow Condensed (400–700) are bundled from `src/assets/fonts/` and hashed by Vite, so there are no Google Fonts requests and the UI renders identically offline. Both are licensed under the SIL Open Font License 1.1 (licence texts live alongside the files).
- **Performance**: the renderer avoids `shadowBlur` (contour glow, headlight and tail-light glows are layered strokes and radial gradients), the HUD avoids live `backdrop-filter` over the animating canvas, and the whole production bundle is ~20 KB gzipped JS + ~6 KB gzipped CSS + ~113 KB of woff2 fonts.
- `dist/` is self-contained and uses relative asset paths, so it can be served from any static host or sub-path.
- `?seed=N` pins the terrain; otherwise each run rolls a random seed.
- Licence: MIT (see `LICENSE`). Fonts: SIL OFL 1.1.
