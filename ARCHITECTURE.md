# Nightfall Ridge — System Architecture

**A zero-server, deterministic, procedural 2D physics game — Vite · TypeScript · Canvas 2D · WebAudio**

| | |
| --- | --- |
| **Project** | Nightfall Ridge — a moonlit, physics-driven hill-climb odyssey |
| **Live** | <https://nightfall-ridge.vercel.app/> |
| **Repository** | <https://github.com/70177855-max/nightfall-ridge> |
| **Architecture style** | Zero-server static SPA · pure deterministic game core · single orchestrating shell · local-only persistence |
| **Runtime dependencies** | None — the shipped bundle has **zero npm runtime dependencies** and makes **zero third-party requests** |
| **Quality gates** | `npm run test:sim` (61 assertions) · `tsc --noEmit` (strict) · `npm run build` · 30-check browser E2E (desktop 1440×900, mobile 390×844, landscape 844×390) |

---

## 1. System Architecture

```text
====================================================================================================
                             NIGHTFALL RIDGE --- ZERO-SERVER SYSTEM ARCHITECTURE
====================================================================================================

┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐
│ 1. INPUT & STATE     │───▶│ 2. SIMULATION CORE   │───▶│ 3. EVENT DISPATCH    │───▶│ 4. PRESENTATION      │───▶│ 5. PROGRESSION, SAVE │
├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤
│ • Keyboard: gas/brake│    │ • advance() @ 60 Hz  │    │ • handleEvent(ev)    │    │ • Canvas 2D renderer │    │ • Garage: 3 upgrades │
│ • Touch pedal capture│    │ • TUNING constants   │    │ • coin → wallet + FX │    │ • Sky / moon / ridges│    │ • Diminishing curve  │
│ • Unlock audio on tap│    │ • Procedural terrain │    │ • fuel → tank + FX   │    │ • Terrain + buggy art│    │ • DerivedStats mults │
│ • Seed via ?seed=N   │    │ • Chassis + 2 wheels │    │ • land → dust + thud │    │ • Particles, floaters│    │ • Coins / best / runs│
│ • State machine (5)  │    │ • Fuel burn / coast  │    │ • stunt → toast + pay│    │ • DOM HUD sync       │    │ • localStorage v1    │
│ • rAF + 1/60 s acc   │    │ • Pickups + stunts   │    │ • crash → shake, sfx │    │ • WebAudio synth SFX │    │ • Debounced writes   │
│ • Blur / tab pause   │    │ • Head-hitbox crash  │    │ • end → run summary  │    │ • CSS overlays/popups│    │ • sanitizeSave guard │
│                      │    │ • drainEvents()      │    │                      │    │                      │    │                      │
└──────────────────────┘    └──────────────────────┘    └──────────────────────┘    └──────────────────────┘    └──────────────────────┘
                                                                    │                                                       ▲
                                                                    │  +coins → save.coins · persist()  (debounced 250 ms)  │
                                                                    └───────────────────────────────────────────────────────┘
                                        ▲                                                                                 │
                                        │  Garage purchase / mute toggle:                                                 │
                                        │  sim.applyUpgrades() · audio.setMuted()                                         │
                                        └─────────────────────────────────────────────────────────────────────────────────┘

Legend:  ───▶ Primary Data Flow    ▲ │ └─┘ Control / Feedback Loop
====================================================================================================
```

### 1.1 Stage responsibilities

| # | Stage | Lives in | Owns | Explicitly does **not** own |
| --- | --- | --- | --- | --- |
| 1 | **Input & State** | `src/main.ts` | Keyboard / pointer listeners, touch pedals, audio-unlock gesture, UI state machine, run seeding, rAF loop and 60 Hz accumulator | Physics, drawing, storage format |
| 2 | **Simulation Core** | `src/game/config.ts`, `terrain.ts`, `vehicle.ts`, `simulation.ts` | Fixed-step rules, physics integration, fuel, pickups, stunts, crash detection, `SimEvent[]` queue | DOM, canvas, audio, `localStorage` |
| 3 | **Event Dispatch** | `handleEvent()` in `src/main.ts` | Translating each `SimEvent` into wallet updates, renderer FX, audio cues, HUD popups, end-of-run transition | Simulation state, physics |
| 4 | **Presentation** | `src/game/renderer.ts`, `src/game/audio.ts`, `index.html`, `src/style.css` | Canvas 2D scene, camera, particles, HUD DOM sync, overlays, procedural WebAudio | Game rules, persistence decisions |
| 5 | **Progression & Save** | `src/game/storage.ts`, `config.ts` (`UPGRADE_*`), garage UI in `main.ts` | Wallet, upgrade levels, diminishing-return math, `DerivedStats`, save schema + sanitisation | Rendering, input handling |

### 1.2 Architectural principles

1. **Zero-server.** Everything is computed and persisted in the browser. Vercel serves immutable static files from its edge CDN; there are no functions, databases, accounts, or API calls.
2. **Deterministic core.** Terrain, pickups and physics are pure functions of `(seed, input, dt)`. The same seed and inputs produce the same run — this is what makes the 61-assertion headless suite possible without a browser or DOM.
3. **Strict layer boundaries.** `src/game/*` never imports from `src/main.ts`, never touches the DOM, and never reads the clock. `renderer.ts` reads simulation state but never mutates it; all mutation happens through `Simulation` methods or `main.ts`.
4. **Data-driven tuning.** Every tunable number lives in `TUNING` / `UPGRADE_DEFS` in `src/game/config.ts` as a single source of truth, consumed by physics, renderer, and tests alike.
5. **Event-driven side effects.** The simulation never calls the renderer, audio engine, or storage. It pushes typed `SimEvent` records that the shell drains once per frame.
6. **Decoupled clocks.** Simulation runs at a fixed 60 Hz independent of display refresh; rendering is free-running on `requestAnimationFrame`.
7. **Cheap by construction.** No art or audio assets: terrain, scenery, the buggy and every sound are generated at runtime. The only shipped assets are five woff2 font files and three small brand images.

---

## 2. Build, Test & Delivery Infrastructure

```text
- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
                                     BUILD, TEST & DELIVERY INFRASTRUCTURE
- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐
│ SOURCE & TOOLCHAIN   │───▶│ BUILD & QUALITY GATE │───▶│ STATIC BUNDLE        │───▶│ VERCEL EDGE DELIVERY │───▶│ CLIENT RUNTIME       │
├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤
│ • TypeScript strict  │    │ • tsc --noEmit strict│    │ • index.html ~9.7 kB │    │ • Framework: Vite    │    │ • Canvas 2D, WebAudio│
│ • Vite 8.4 dev server│    │ • vite build → es2022│    │ • JS ~20 KB gzip     │    │ • CDN, zero functions│    │ • rAF free-run render│
│ • Pure TS game core  │    │ • Relative URL base  │    │ • CSS ~6 KB gzip     │    │ • 1y immutable cache │    │ • 60 Hz fixed sim    │
│ • main.ts app shell  │    │ • CSS + fonts hashed │    │ • Fonts: 113 KB woff2│    │ • Art cache 86400 s  │    │ • localStorage save  │
│ • HTML + CSS + SVG   │    │ • test:sim 61 checks │    │ • Social preview art │    │ • Security headers   │    │ • 0 third-party calls│
│ • tools/sim-test.ts  │    │ • npm run build gate │    │ • Zero server code   │    │ • cleanUrls: true    │    │ • ?seed=N determinism│
└──────────────────────┘    └──────────────────────┘    └──────────────────────┘    └──────────────────────┘    └──────────────────────┘

   Delivery: Edge CDN ──HTTPS──▶ Browser   ·   immutable hashed /assets/*  ·  gzip/brotli  ·  zero API calls
```

### 2.1 Toolchain pipeline

```text
  npm run dev        ──▶  Vite 8.4 dev server on :3200 (HMR, LAN accessible via --host)

  npm run test:sim   ──▶  tsc -p tsconfig.sim.json  ──▶  .sim-build/  (CommonJS emit)
                                                    ──▶  node .sim-build/tools/sim-test.js
                                                         61 assertions · non-zero exit gates release

  npm run build      ──▶  tsc --noEmit (strict)  ──▶  vite build  (base "./", target es2022)
                                                      ├─▶ index.html                    9.73 kB │ gzip  2.51 kB
                                                      ├─▶ assets/index-*.css           24.42 kB │ gzip  6.14 kB
                                                      ├─▶ assets/index-*.js            56.45 kB │ gzip 20.42 kB
                                                      ├─▶ assets/*.woff2               5 files  │ ~113 kB
                                                      └─▶ favicon.svg · apple-touch-icon.png · og.jpg · robots.txt

  npm run preview    ──▶  vite preview on :3200 (serves dist/)

  git push / vercel  ──▶  Vercel Edge CDN  (vercel.json: framework vite · output dist · cache + security headers)
```

### 2.2 Vercel delivery configuration (`vercel.json`)

| Concern | Setting |
| --- | --- |
| Framework / build | `framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"` |
| URLs | `cleanUrls: true` |
| Hashed assets | `/assets/(.*)` → `Cache-Control: public, max-age=31536000, immutable` |
| Static art | `/(favicon\.svg\|apple-touch-icon\.png\|og\.jpg\|robots\.txt)` → `public, max-age=86400` |
| Security headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: camera=(), microphone=(), geolocation=()` |
| Server-side surface | None — no serverless functions, no environment variables, no runtime config |

### 2.3 Verification layers

| Gate | Command | What it proves |
| --- | --- | --- |
| Type safety | `tsc --noEmit` (part of `npm run build`) | Strict TS 5.9 across `src/` and `tools/`; no unused locals/params, no fallthrough |
| Headless simulation suite | `npm run test:sim` | 61 assertions across terrain determinism/smoothness, vehicle settling, fuel low-beep/coast/stop/rescue, flips/frontflips/landing grace, head-hitbox crash, full-run integration, upgrade costs and diminishing returns |
| Production bundle | `npm run build` | Vite 8 emits a self-contained `dist/` with relative URLs |
| Browser E2E (pre-release) | Puppeteer against `vite preview` | 30 checks: menu, HUD, garage purchase + reload persistence, pause/garage round-trips, wipeout end + stats, Ride Again, mute persistence, touch pedals, zero console errors across desktop, portrait and landscape viewports |

---

## 3. Module Dependency Graph

```text
                                  ┌─────────────────────────┐
                                  │ src/main.ts — app shell │
                                  ├─────────────────────────┤
                                  │ state machine · input   │
                                  │ handleEvent() · persist │
                                  │ garage UI · rAF loop    │
                                  └─────────────────────────┘
                                               │
            ┌────────────────────────┬─────────┴──────────────┬────────────────────────┐
            ▼                        ▼                        ▼                        ▼
 ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐
 │ simulation.ts       │  │ renderer.ts         │  │ audio.ts            │  │ storage.ts          │
 ├─────────────────────┤  ├─────────────────────┤  ├─────────────────────┤  ├─────────────────────┤
 │ fixed-step run rules│  │ Canvas 2D scene     │  │ procedural WebAudio │  │ localStorage save v1│
 │ fuel, stunts, crash │  │ camera + particles  │  │ engine + one-shots  │  │ sanitizeSave() guard│
 │ emits SimEvent[]    │  │ reads sim + terrain │  │ no module imports   │  │ imports config      │
 └─────────────────────┘  └─────────────────────┘  └─────────────────────┘  └─────────────────────┘
            │       └────────────────┼──────┐                                          │
            ▼                        ▼      ▼                                          ▼
 ┌─────────────────────┐          ┌─────────────────────────┐            ┌─────────────────────────┐
 │ vehicle.ts          │          │ terrain.ts              │            │ config.ts               │
 ├─────────────────────┤          ├─────────────────────────┤            ├─────────────────────────┤
 │ chassis + 2 wheels  │          │ deterministic terrain   │            │ TUNING (single source)  │
 │ raycast suspension  │─────────▶│ pickupsInRange + noise  │───────────▶│ UPGRADE_DEFS, stats     │
 │ uses terrain, config│          │ imports config          │            │ no imports              │
 └─────────────────────┘          └─────────────────────────┘            └─────────────────────────┘
```

| Module | Kind | Responsibility | Imports (value) | Imports (type-only) |
| --- | --- | --- | --- | --- |
| `src/main.ts` | Shell / orchestrator | State machine, input, persistence triggers, garage UI, HUD sync, event dispatch, rAF loop | `style.css`, `config`, `simulation`, `renderer`, `audio`, `storage`, `terrain` | `UpgradeKey`, `EndReason`, `SimEvent` |
| `src/game/simulation.ts` | Pure rules | Fixed-step `Simulation`: fuel, pickups, stunts, crash/end, `SimEvent[]` | `config`, `terrain`, `vehicle` | `DerivedStats`, `Upgrades`, `Vehicle` |
| `src/game/vehicle.ts` | Pure physics | Rigid chassis + two raycast suspension wheels, tire forces, air control, head hitbox | `config`, `terrain` | `DerivedStats`, `Vec2` |
| `src/game/terrain.ts` | Pure math | Deterministic heightfield, slope/normal/signed distance, deterministic pickups, noise | `config` | `Vec2` |
| `src/game/config.ts` | Data + math | `TUNING`, `UPGRADE_DEFS`, `upgradeCost`, `upgradeFraction`, `getDerivedStats` | — | — |
| `src/game/renderer.ts` | Presentation | Canvas 2D scene, camera, drawing, particles, floaters, screen shake | `config`, `terrain` | `Simulation`, `Vehicle` |
| `src/game/audio.ts` | Presentation | Procedural WebAudio engine note and one-shot SFX | — | — |
| `src/game/storage.ts` | Persistence | `SaveData` schema, `sanitizeSave`, `loadSave`, `writeSave` | `config` | `UpgradeKey`, `Upgrades` |
| `tools/sim-test.ts` | Verification | Node-only headless test runner (never bundled) | `config`, `terrain`, `simulation` | `Upgrades`, `Vehicle` |

---

## 4. Application State Machine

`main.ts` owns a five-state UI machine (`type State = "menu" | "playing" | "paused" | "garage" | "ended"`), mirrored to CSS via `document.body.dataset.state`.

```text
┌───────────────────────┐ Start · Enter · Space ┌───────────────────────┐   SimEvent: end       ┌───────────────────────┐
│ MENU                  │                       │ PLAYING               │                       │ ENDED                 │
├───────────────────────┤──────────────────────▶├───────────────────────┤──────────────────────▶├───────────────────────┤
│ menuSim showcase      │◀──────────────────────│ sim.advance() @ 60 Hz │◀──────────────────────│ results overlay       │
│ best · wallet · runs  │     Quit to Menu      │ live HUD · FX · audio │   Ride Again · R      │ best · totalRuns saved│
└───────────────────────┘                       └───────────────────────┘                       └───────────────────────┘
            │                                         ▲           │                                         │
            │                                         │           │ Esc · P · pause btn · tab hidden        │
            │              Resume · Esc · P · Enter ─▶│           │                                         │
            │                                         │           ▼                                         │
            │                                   ┌───────────────────────┐                                   │
            │                                   │ PAUSED                │                                   │
            │                                   ├───────────────────────┤                                   │
            │ Garage                            │ renderer dt = 0       │                         Garage    │
            │                                   │ inputs cleared        │                                   │
            │                                   └───────────────────────┘                                   │
            │                                               │             ▲                                 │
            │                                               │             │                                 │
            │                                               │ Garage      │                                 │
            │                                               │             │ Back · Esc                      │
            │                                               │             │                                 │
            ▼                                               ▼             │                                 ▼
  ┌───────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ GARAGE (modal)                                                                                                    │
  ├───────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ entered from MENU · PAUSED · ENDED   →   garageReturn remembers the origin                                        │
  │ Back / Esc returns there · upgrades apply live: sim.applyUpgrades() + menuSim.applyUpgrades()                     │
  │ buyUpgrade(): save.coins − cost · level + 1 · flushSave() · rebuild garage cards                                  │
  └───────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| From | Trigger | To | Side effects |
| --- | --- | --- | --- |
| `menu` | **Start**, `Enter`, `Space`, `btnStart` | `playing` | `audio.unlock()`, `flushSave()`, seed = `fixedSeed \|\| random`, `sim.reset()`, `renderer.resetCamera(sim)`, clear inputs/popups |
| `playing` | `Esc`, `P`, pause button, `visibilitychange` → hidden | `paused` | `clearInputs()` |
| `playing` | `SimEvent { type: "end" }` (crash or dry tank) | `ended` | `endRun()`: best distance, `totalRuns++`, `flushSave()`, fill results panel, `audio.fanfare()` on fuel end |
| `paused` | `Esc`, `P`, **Resume**, `Enter`, `Space` | `playing` | — |
| `paused` / `ended` | **Restart Run** / `R` / **Ride Again** | `playing` | Fresh run via `startRun()` |
| `paused` / `ended` | **Garage** | `garage` | `garageReturn` remembers origin, inputs cleared |
| `menu` | **Garage** | `garage` | `garageReturn = "menu"` |
| `garage` | **Back**, `Esc` | `garageReturn` | — |
| `paused` / `ended` | **Quit to Menu** / **Menu** | `menu` | `flushSave()`, `menuSim.reset(MENU_SEED)`, `updateMenuMeta()` |
| any | `M`, ♪ buttons | same | `save.muted` toggles → `audio.setMuted()` → `persist()` |

### 4.1 Input mapping

| Action | Keyboard | Touch / pointer |
| --- | --- | --- |
| Gas / lean back (backflip) | `ArrowRight`, `KeyD` | **GAS** pedal (`pointerdown`/`up`/`cancel` + pointer capture) |
| Brake / reverse / lean forward (frontflip) | `ArrowLeft`, `KeyA` | **BRAKE** pedal |
| Pause / resume · close garage | `Escape`, `KeyP` | ❚❚ button |
| Restart (paused or ended) | `KeyR` | **Ride Again** / **Restart Run** |
| Mute | `KeyM` | ♪ button |
| Confirm | `Enter`, `Space` (ignored when a button/input has focus) | buttons |

Touch capability is detected via `matchMedia("(pointer: coarse)")` or `navigator.maxTouchPoints > 0`; `body.is-touch` reveals the pedals. Window `blur` clears keyboard flags; `visibilitychange` pauses a live run and flushes the save.

---

## 5. Frame Loop & Time Model

```text
  requestAnimationFrame(frame)
    │  dtRaw = (now − last) / 1000 ; last = now
    │  dt    = clamp(dtRaw, 0, 0.1) ; clock += dt
    │
    ├─ state === "playing" ────────────────────────────────────────────────────────────┐
    │    1. sim.advance(dt, { gas, brake })        fixed 1/60 s steps, ≤ 8 per frame    │
    │    2. for (ev of sim.drainEvents()) handleEvent(ev)                               │
    │    3. updateHud()                                                                 │
    │    4. audio.updateEngine(v.engineRpm, load, on, outOfFuel ? 0.82 : 1)             │
    │    5. renderer.render(sim, dt, clock, "game")                                     │
    │                                                                                    │
    ├─ state === "menu"  OR  (state === "garage" && garageReturn === "menu") ───────────┤
    │    audio.updateEngine(0, 0, false)                                                │
    │    renderer.render(menuSim, dt, clock, "menu")     passive showcase simulation    │
    │                                                                                    │
    └─ paused · garage-from-run · ended ────────────────────────────────────────────────┘
         audio.updateEngine(0, 0, false)
         renderer.render(sim, state === "ended" ? dt : 0, clock, "game")
             → dt = 0 freezes the world while paused / shopping
             → dt > 0 lets particles, dust and floaters settle after a wipeout
```

### 5.1 Fixed-timestep accumulator (`Simulation.advance`)

```text
advance(dtReal, input)
  │  input latched: gas, brake
  │  if phase === "ended" → return
  │  acc += clamp(dtReal, 0, 0.1)                      ← maxFrameDt = 0.1 s
  ▼
while (acc ≥ 1/60  &&  steps < 8):                     ← fixedDt = 1/60, maxSubSteps = 8
      step()                                           ← one deterministic 16.67 ms tick
      acc -= 1/60 ; steps++
      if phase === "ended" → acc = 0 ; break
  │
  └─ if steps hit the cap: acc = min(acc, 1/60)       ← anti-snowball after long hitches
```

| Property | Value | Why |
| --- | --- | --- |
| Fixed step | `1/60 s` (16.67 ms) | Stable spring/damper integrator and identical physics on 60/120/144 Hz displays |
| Max frame delta | `0.1 s` | Tab-switch or hitch cannot produce a giant impulse |
| Max sub-steps / frame | `8` | Bounds CPU cost per frame; leftover accumulator is clamped so the sim never spirals |
| Render clock | Free-running rAF | Camera, particles, sky, stars, floaters and audio keep moving smoothly regardless of sim step count |

---

## 6. Simulation Core

The core (`src/game/`) is a pure TypeScript library with no DOM or browser API usage. World units are **metres / seconds / radians**; `+x` is forward, `y` is up, positive angle is CCW (nose-up while airborne).

### 6.1 Terrain model — `terrain.ts`

The ridge is an **infinite, stateless, deterministic heightfield**: there are no stored chunks, no streaming buffers and no seams — `terrainHeight(x, seed)` evaluates the surface analytically at any `x`.

```text
terrainHeight(x, seed)
  ├─ x ≤ 11            → 0                                  (flat start line)
  ├─ x ≥ 38            → rawHeight(x, seed) − rawHeight(0, seed)
  └─ 11 < x < 38       → raw × quintic((x − 11) / 27)       (smooth C² start blend)

rawHeight(x, seed)
  ├─ domain warp       : w = x + 1.6 · sin(x / 41 + phase(9, seed))
  ├─ 4 sine swells     : 3.2·sin(w/17.5 + p1) + 1.75·sin(w/8.6 + p2)
  │                      + 0.8·sin(w/4.4 + p3) + 0.28·sin(w/2.05 + p4)
  ├─ 4-octave Perlin   : amp 0.95 × 0.52ᵏ , freq (1/25) × 2.07ᵏ , seeds seed+101(k+1)
  └─ per 26 m cell     : roll = hash01(k·13+5, seed+501)
                         roll < 0.52 → kicker (asymmetric gaussian, steep landing side)
                         roll < 0.76 → bowl   (broad soft dip)
                         else        → plain
```

- **Hash & noise:** `hash01(n, seed)` is a 32-bit integer mixer; `perlin1(x, seed)` is 1-D gradient noise with a quintic fade. `rawZero(seed)` is memoised per seed in `r0Cache`.
- **Queries:** `terrainSlope(x, seed)` uses a central difference with ε = 0.04; `terrainNormal()` returns the unit up-normal; `terrainSignedDistance(x, y, seed)` projects `(y − height)` onto that normal (positive = above ground). These feed wheel raycasts, chassis collisions, the head hitbox, and landing FX.
- **Pickups (`pickupsInRange(seed, xMin, xMax, collected?)`) are generated on demand from cell indices** — nothing is spawned or saved per item; collected items are simply filtered by id from `Simulation.collected`.

| Pickup | Cell | Spawn rule | Value | Collect radius |
| --- | --- | --- | --- | --- |
| Coin arc | 30 m | 86 % chance per cell (cell 0 always), 5–7 coins, 1.15 m spacing, parabolic lift 0.75–1.85 m above surface; ids `c:k:i` | +10 coins | 0.85 m |
| Fuel can | 150 m | Always one per cell at `x = 150k + 55…90`; id `f:k` | +22 fuel | 1.05 m |

### 6.2 Vehicle physics tick — `vehicle.ts`

The buggy is a **rigid chassis** (mass 190, inertia 112) with **two independent raycast suspension wheels** (rear anchor −1.04, −0.1; front anchor +1.04, −0.1). `stepVehicle(v, input, stats, seed, dt)` returns `headHit`.

```text
stepVehicle(v, { gas, brake, engineOn }, stats, seed, dt)
  │
  ├─[1] Forces: gravity (m·g, g = 22) + quadratic air drag (k = 0.0022)
  │
  ├─[2] PASS 1 — suspension raycasts (×2 wheels)
  │        march down the chassis-down axis from the anchor: 18 samples,
  │        then 9 bisection steps against terrainSignedDistance − wheelRadius (0.44)
  │        comp = restLength − hitDistance
  │        N = stiffness·comp − damping·vn  + bumpStop if comp > travel
  │            stiffness 18500 · damping 1150·dampingMul · travel 0.28·travelMul · bump ×8
  │        accumulate normal force + torque at contact
  │
  ├─[3] PASS 2 — longitudinal tire forces (per contacting wheel)
  │        load share = N_i / ΣN   (acts like a centre diff)
  │        gas      : engineForce·share·gas·(1 − (vFwd / maxSpeed)²)
  │        brake    : −engineForce·0.5·brakeFactor (1.2) when vt > 0.7  (mechanical, works without fuel)
  │        reverse  : −engineForce·share·reverseFactor (0.72)·brake·(1 − (vRev / 0.55·maxSpeed)²)  (engine on)
  │        rolling  : −vt · rollingResistance (0.008; ×6 when engine off) · N
  │        grip     : |F| ≤ grip·N (0.98·gripMul) → excess becomes slip ∈ [0, 1]
  │
  ├─[4] Chassis collision — 7 sample points (roll cage, bumpers, underbody; radius 0.05)
  │        penalty normal Fn = 130000·pen − 3600·vn (capped 60 000 N) + tangential friction 0.65
  │
  ├─[5] Mid-air pitch control (airborne && engineOn)
  │        τ += (gas − brake) · airTorque (1700), limited near 0.9·maxAngularSpeed (11.5)
  │        angular drag 0.28 + airStabilize 4.2 when no pitch input (×0.35 when countering)
  │        takeoff clamp: |ω| ≤ 2.6 rad/s on the first airborne step
  │
  ├─[6] Semi-implicit Euler:  v += F/m·dt ; ω += τ/I·dt ; x += vx·dt ; y += vy·dt ; θ += ω·dt
  │
  ├─[7] Wheel spin (visual + audio): vt/R + slip boost on ground, free-rev in air, decay otherwise
  │
  └─[8] Telemetry: airborne, airTime, driveSlip, engineRpm (smoothed at 7/s),
          headHit = terrainSignedDistance(headLocal, seed) ≤ headRadius (0.21)
```

| Derived stat (base → max level 8) | Base | Multiplier at L8 | Source |
| --- | --- | --- | --- |
| `engineForce` | 5000 N | ×1.80 | Engine `torqueBonus 0.8` |
| `maxSpeed` | 23 m/s (82.8 km/h) | ×1.42 | Engine `speedBonus 0.42` |
| `travel` | 0.28 m | ×1.55 | Suspension `travelBonus 0.55` |
| `damping` | 1150 N·s/m | ×1.85 | Suspension `dampingBonus 0.85` |
| `grip` | 0.98 | ×1.60 | Tires `gripBonus 0.60` |

At spawn, `createVehicle(seed)` places the COM using `restingComY()` with static compression `m·g·0.5 / stiffness ≈ 0.113 m`, so the buggy settles onto its springs instead of dropping in.

### 6.3 Run rules — `Simulation.step()` (`simulation.ts`)

```text
Simulation.step()                                    (one fixed 1/60 s tick)
  │
  ├─[1] stepVehicle(...) → headHit
  ├─[2] fuel   : burn = 2.2/s · dt + 0.045/m · max(0, Δx)
  │              fuel ≤ 25 % → "lowfuel" beep every 1.0 s
  │              fuel ≤ 0    → outOfFuel = true, event "outoffuel"
  ├─[3] pickups: pickupsInRange(seed, x−8, x+10, collected) vs 4 body circles
  │              (COM, nose 1.12, tail −1.12, roll cage 0.7)
  │              coin → runCoins += 10, event "coin"
  │              fuel → fuel = min(100, fuel + 22); if outOfFuel → rescue (outOfFuel=false), event "fuel"
  ├─[4] progress: distance = max(distance, x − 4), topSpeed, time
  ├─[5] airtime : takeoff → resolve any pending stunt, reset airRot/airTimer, event "takeoff"
  │              airborne → airRot += angVel·dt, airTimer += dt, totalAirTime += dt, bestAir
  │              landing  → onLanding(prevVy): event "land" (impact = −prevVy + 0.2·|ω|)
  │                         flips = floor((|airRot| + 0.5) / 2π)
  │                         flips ≥ 1 → pendingStunt { backflip if airRot > 0 else frontflip,
  │                                       coins = 40·flips·(1 + 0.5·(flips−1)) }
  │                         else airTime ≥ 1.3 s → pendingStunt { BIG AIR, +15 }
  │                         payout confirmed after landingGrace 0.22 s without a crash
  ├─[6] crash  : headHit → phase = "crashed", pendingStunt cancelled, crashTimer = 0.95 s,
  │              event "crash"  →  when crashTimer ≤ 0 → end("crash")
  └─[7] coast  : outOfFuel & speed < 0.8 m/s for 1.0 s → end("fuel")
```

**Simulation phases:** `playing → crashed → ended` (head hit) or `playing → ended` (dry tank coast-out). `end(reason)` emits `{ type: "end", reason }` exactly once.

### 6.4 Event contract (`SimEvent`)

| Event | Payload | Consumed by `handleEvent()` → effect |
| --- | --- | --- |
| `coin` | `x, y, value` | `save.coins += value`, `persist()`, `renderer.emitCoin()`, `audio.coin()` |
| `fuel` | `x, y, amount, resumed` | `renderer.emitFuel()`, `audio.fuel(resumed)` (rescue adds a 5th chime note) |
| `lowfuel` | — | `audio.lowFuel()` (double beep) |
| `outoffuel` | — | `audio.outOfFuel()`, `renderer.emitOutOfFuel()` (sputter burst) |
| `takeoff` | `x, y` | Reserved FX hook (no-op today) |
| `land` | `impact, airTime, x, y` | `renderer.emitLand(x, terrainHeight(x, seed), impact)` (dust + shake), `audio.land(impact)` |
| `stunt` | `kind, flips, coins, label, airTime, x, y` | `save.coins += coins`, `persist()`, `renderer.emitStunt()`, `audio.stunt(flips, big)`, `showStuntPopup(label, coins)` |
| `crash` | `x, y, vx, vy` | `renderer.emitCrash()` (shake + embers), `audio.crash()` |
| `end` | `reason: "crash" \| "fuel"` | `endRun(reason)` → stats, overlay, `state = "ended"` |

---

## 7. Presentation Layer

### 7.1 Canvas 2D renderer — `renderer.ts`

One full-viewport `<canvas id="game">` with `getContext("2d", { alpha: false })`. `resize()` reads the CSS box, caps DPR at 2, resizes the backing store, and computes `baseZoom = min(W / metersWide, H / 12.2)` with `metersWide` ∈ {15 (<560 px), 21 (<900), 23.5 (<1300), 25}.

**Per-frame pipeline (`render(sim, dt, time, mode)`):**

```text
  1. Reset transform / alpha / composite; fill whole buffer #03050e
     (opaque buffer persists between frames → explicit clear prevents ghosting)
  2. Camera
     ├─ gameplay : look-ahead  x + clamp(vx·0.42 + (airborne ? vx·0.14 : 0), −4.2, 7.2)
     │             height      y + 1.25 + clamp(vy·0.055, −0.9, 1.5)
     │             exp smoothing Kx = 3.6, Ky = 2.7
     │             zoom-out    1 − 0.13·(speed/30)² − 0.10·clamp(alt/9)   (smoothed 2.2)
     │             shake       decays e^(−6.5·dt), capped 26 px
     └─ menu     : slow sinusoidal drift + portrait-aware framing (buggy above copy)
  3. Sky         → painted horizon band clamp(sy(0), 0.42H, 0.60H), dusk gradient, milky band,
                   190 deterministic stars (twinkle), shooting star, moon + craters + halo, haze
  4. Ridges      → 3 parallax layers hung from the painted horizon, pine silhouettes, rim light, mist
  5. Terrain     → surface sampled every 6 px → soil gradient body, rim underglow, strata flecks,
                   tufts + stones, glowing amber contour
  6. Pickups     → deterministic coin arcs & fuel cans from pickupsInRange() (not yet collected)
  7. Car shadow  → soft ellipse on the surface
  8. Vehicle     → headlight beam (additive), suspension arms/coilovers, wheels + tread, mudguards,
                   engine block + exhaust, underbody, shell, stripes, shading, emblem, bull bar,
                   headlight / tail-light radial glows, roll cage, driver + helmet
  9. Particles & floaters  → dust, smoke, gold/teal pickups, embers, sparks; "+10" / stunt text
 10. Atmosphere  → radial vignette
```

- **Effects API** (called from `handleEvent`): `emitCoin`, `emitFuel`, `emitLand`, `emitCrash`, `emitStunt`, `emitOutOfFuel`, `addShake`. Particles are capped at ~420 (oldest dropped), with continuous dust/exhaust emitted while driving.
- **No `shadowBlur` anywhere.** Contour glow = 5 stacked translucent strokes (`glowLayers`) + `#ff9f3f` core + `#ffe4ae` highlight; headlight/tail-light glows = radial gradients; the menu backdrop keeps CPU-cheap gradients.

### 7.2 Procedural WebAudio — `audio.ts`

Every sound is synthesised at runtime; there are no audio files. The `AudioContext` is created lazily inside `unlock()`, which is called from user gestures (Start button, pedal `pointerdown`, first `pointerdown`, garage purchase) to satisfy autoplay policies.

```text
   CONTINUOUS ENGINE NOTE                         ONE-SHOT SFX
   updateEngine(rpm, load, active, timeScale)     coin · fuel · lowFuel · outOffuel · land
                                                  stunt · crash · click · upgrade · denied · fanfare
                    │                                                 │
                    ▼                                                 ▼
   ┌─────────────────────────────────┐            ┌───────────────────────────────────────┐
   │ Osc1 sawtooth   f               │            │ tone(f, dur, type, gain, when, fEnd)  │
   │ Osc2 square     f × 1.502       │            │   OscillatorNode → gain envelope      │
   └─────────────────────────────────┘            │ noiseBurst(dur, gain, filter, freq, q)│
                    │                             │   1.2 s noise buffer → biquad → env   │
                    ▼                             └───────────────────────────────────────┘
   ┌─────────────────────────────────┐                                │
   │ Biquad lowpass  (Q 1.1)         │                                │
   │ cutoff = 260 + 1500r + 420l Hz  │                                │
   └─────────────────────────────────┘                                │
                    │                                                 │
                    ▼                                                 │
   ┌─────────────────────────────────┐                                │
   │ engGain = 0 … 0.16              │                                │
   │ f = (46 + 148r + 14l)·timeScale │                                │
   └─────────────────────────────────┘                                │
                    │                                                 │
                    └───────────────────────┬─────────────────────────┘
                                            ▼
                            ┌───────────────────────────────┐
                            │ master Gain = 0.8  /  0 muted │ ← setMuted()
                            │ setMuted() ramps in 20 ms     │
                            └───────────────────────────────┘
                                            │
                                            ▼
                                AudioContext.destination
```

- `timeScale = 0.82` when out of fuel lowers the whole engine voice (sagging, dying engine); `updateEngine(0, 0, false)` silences it in menu/pause/end.
- Coin pickups chain a combo scale `[1, 1.122, 1.26, 1.335, 1.498, 1.682]` that resets after 0.9 s without a coin.
- `setMuted()` ramps master gain with `setTargetAtTime(…, 0.02)` — mute state is persisted in `SaveData.muted`.

### 7.3 DOM HUD, overlays & CSS — `index.html`, `style.css`

- **HUD** (`#hud`): fuel card (bar width, `LOW FUEL` / `OUT OF FUEL · COASTING FOR A CAN` pills), distance + best, run coins + wallet, speed ring, mute + pause buttons, `aria-live="polite"` stunt toast stack (max 3), and touch pedals (`#touch`, shown only when `state === "playing" && isTouch`).
- **Overlays**: `#menu`, `#pause`, `#garage`, `#end` are toggled by `syncUi()` via the `.hidden` class; each overlay is a `role="dialog" aria-modal="true"` panel. Garage cards are rebuilt from `UPGRADE_DEFS` on open/purchase, preserving panel scroll position.
- **`updateHud()`** runs every playing frame; `setText()` skips identical writes, and fuel/speed values are rounded before touching the DOM.
- **Typography**: Cinzel (variable 400–900) and Barlow Condensed (400/500/600/700) are self-hosted woff2 files declared with `@font-face` in `style.css` (SIL OFL 1.1, licence files colocated). Zero external font requests.
- **Responsive layout**: breakpoints at 900 px (HUD compaction), 860 px (overlays drop `backdrop-filter` for a flat `rgba(3,4,10,0.84)`), 480 px (menu actions in one row, smaller pedals), and `max-height: 520px` (landscape phone). `viewport-fit=cover` plus `env(safe-area-inset-*)` padding keeps controls clear of notches.
- **Accessibility & resilience**: `:focus-visible` amber outlines, `aria-label`s on icon buttons and pedals, `prefers-reduced-motion` collapses decorative animations, and the HUD avoids live `backdrop-filter` over the animating canvas (blur remains only on desktop overlays, where the sim is frozen or dimmed).

---

## 8. Progression & Persistence

### 8.1 Upgrade model (`config.ts`)

Three upgrades, `MAX_UPGRADE_LEVEL = 8`. Diminishing returns:

```text
diminish(level, halfPoint)      = level / (level + halfPoint)            (halfPoint = 3)
upgradeFraction(level, hp)      = diminish(level, hp) / diminish(8, hp)  → 0…1, level 8 = 1
upgradeCost(key, level)         = max(5, round(baseCost · (level + 1)^1.35 / 5) · 5)
                                  (Infinity when level ≥ 8)
```

| Upgrade | Base cost | Maxed bonus | Level-8 multiplier | Effect |
| --- | --- | --- | --- | --- |
| **Engine** | 60 | +80 % torque, +42 % top speed | `torqueMul 1.80`, `maxSpeedMul 1.42` | `engineForce`, `maxSpeed` |
| **Suspension** | 50 | +55 % travel, +85 % damping | `travelMul 1.55`, `dampingMul 1.85` | `travel`, `damping` |
| **Tires** | 50 | +60 % grip | `gripMul 1.60` | `grip` |

Purchases deduct from `save.coins`, increment the level, `flushSave()`, and call `sim.applyUpgrades(save.upgrades)` and `menuSim.applyUpgrades(save.upgrades)` so upgrades take effect instantly — even mid-run or mid-coast.

### 8.2 Save schema (`storage.ts`)

Storage key: **`nightfall-ridge:save:v1`** (`window.localStorage`, JSON).

```json
{
  "coins": 0,
  "upgrades": { "engine": 0, "suspension": 0, "tires": 0 },
  "bestDistance": 0,
  "muted": false,
  "totalRuns": 0
}
```

- `sanitizeSave(raw)` coerces every field: non-negative finite integers (`toCount`), levels clamped to `0…8`, `muted` strictly boolean, defaults filled for anything missing or malformed.
- `loadSave()` catches corrupt JSON, private-mode and disabled-storage errors → returns `defaultSave()`; `writeSave()` swallows quota/security errors so a run never crashes because persistence failed.
- Writes are debounced 250 ms via `persist()` and flushed synchronously on `startRun`, `goMenu`, `endRun`, `buyUpgrade`, `pagehide`, `beforeunload`, and tab hide.

---

## 9. Repository Map

```text
nightfall-ridge/
├─ index.html                  DOM contract: canvas, HUD, menu, pause, garage, end, touch pedals, meta/OG tags
├─ src/
│  ├─ main.ts                  app shell: state machine, input, persistence, garage, HUD, event dispatch, rAF loop
│  ├─ style.css                self-hosted @font-face, themed HUD/overlays, responsive + reduced-motion rules
│  ├─ assets/fonts/            5 × woff2 (Cinzel variable, Barlow Condensed 400–700) + OFL licence texts
│  └─ game/
│     ├─ config.ts             TUNING, UPGRADE_DEFS, upgradeCost/upgradeFraction, getDerivedStats
│     ├─ terrain.ts            hash01, perlin1, terrainHeight/Slope/Normal/SignedDistance, pickupsInRange
│     ├─ vehicle.ts            Vehicle/WheelState, createVehicle, stepVehicle, headWorld
│     ├─ simulation.ts         Simulation class, phases, fuel, stunts, crash, SimEvent union
│     ├─ renderer.ts           Renderer: camera, sky/moon/ridges, terrain, pickups, vehicle, particles, floaters
│     ├─ audio.ts              GameAudio: WebAudio engine note + procedural one-shot SFX
│     └─ storage.ts            SaveData, sanitizeSave, loadSave, writeSave
├─ tools/sim-test.ts           headless Node suite: 61 assertions (autopilot full runs + unit invariants)
├─ public/                     favicon.svg · apple-touch-icon.png · og.jpg · robots.txt (copied verbatim to dist/)
├─ vercel.json                 framework/build/output, cache rules, security headers
├─ vite.config.ts              base "./", dev/preview port 3200, build target es2022
├─ tsconfig.json               strict TS 5.9 for src + tools (noEmit)
├─ tsconfig.sim.json           CommonJS emit of the pure core + tests into .sim-build/
├─ package.json                scripts, engines node >=20, license MIT
├─ README.md                   quick start, controls, tuning, deploying, notes
├─ ARCHITECTURE.md             this document
└─ LICENSE                     MIT (fonts: SIL OFL 1.1)
```

**Generated / ignored:** `node_modules/`, `dist/`, `.sim-build/`, `*.tsbuildinfo`, `.vercel/`, env files, logs, OS junk.

---

## 10. Engineering Characteristics

| Characteristic | How it is achieved | Measured / Verified |
| --- | --- | --- |
| **Zero server footprint** | Static Vite bundle on Vercel CDN; no functions, DB, auth, or runtime env vars | 0 API routes · 0 third-party requests |
| **Determinism** | All terrain/pickups/physics are pure functions of `(seed, dt, input)`; `?seed=N` pins the ridge; menu showcase uses fixed `MENU_SEED = 1337` | 61 headless assertions, including same-seed reproducibility |
| **Small payload** | Hand-written Canvas 2D renderer, no engine, no art/audio assets; fonts subset to latin woff2 | JS 20.4 KB gz · CSS 6.1 KB gz · 5 fonts ≈ 113 KB |
| **Frame-time safety** | Fixed 1/60 s sim with ≤ 8 sub-steps and accumulator clamp; render is stateless per frame | Sim time independent of 60/120/144 Hz displays |
| **GPU / paint cost** | No `shadowBlur`, no live `backdrop-filter` over the canvas, DPR ≤ 2, particle cap ~420, 6 px terrain sampling | 5-stroke glow + gradients only |
| **Resilience** | `sanitizeSave()` + `try/catch` around storage; audio unlock failures are swallowed; missing `AudioContext` or Canvas 2D is guarded | Corrupt storage → fresh save, game still runs |
| **Mobile readiness** | Pointer-capture pedals, `is-touch` layout, safe-area insets, portrait + landscape breakpoints, `viewport-fit=cover` | Verified at 390×844 and 844×390 |
| **Accessibility** | Focus-visible outlines, ARIA labels/pressed states, modal dialog roles, `aria-live` stunt feed, reduced-motion support | Keyboard-complete (Enter/Space/Esc/P/R/M) |
| **Licensing hygiene** | MIT for code; OFL texts shipped beside the two font families; `robots.txt` allow-all | `LICENSE` + `src/assets/fonts/OFL-*.txt` |
| **Deployability** | `vercel.json` preset + cache/security headers; relative `base: "./"` also works on GitHub Pages or any sub-path | Live at nightfall-ridge.vercel.app |

---

## 11. Invariants & Extension Guide

**Invariants to preserve when changing the code**

1. `src/game/*` must stay free of DOM, `window`, `localStorage`, and `performance.now()` access (only `audio.ts`, `storage.ts`, `renderer.ts`, and `main.ts` touch browser APIs — the simulation core itself is `config`, `terrain`, `vehicle`, `simulation`).
2. `Simulation.step()` must never call presentation code; emit a `SimEvent` instead and let `handleEvent()` fan out.
3. `renderer.ts` must treat `Simulation` / `Vehicle` as read-only.
4. Every gameplay number lives in `TUNING` or `UPGRADE_DEFS`; tests read the same constants, so tuning changes do not break assertions unless behaviour changes.
5. Any change to the pure core must keep `npm run test:sim` at 61/61 and `npm run build` clean.

**Common extensions**

| Goal | Touch points |
| --- | --- |
| Tune feel | `TUNING` in `config.ts` (chassis, suspension, drive, fuel, pickups, stunts, crash) — then run `npm run test:sim` and `npm run build` |
| Add an upgrade | Add a key to `UpgradeKey` / `UPGRADE_DEFS` / `UPGRADE_KEYS`; add its multipliers to `DerivedStats` + `getDerivedStats()`; consume in `vehicle.ts`; add an effect row in `effectRows()` (`main.ts`) and an icon in `ICONS` |
| Add a pickup type | Extend `PickupKind` + `pickupsInRange()` in `terrain.ts`; handle in `Simulation.collectPickups()` with a new `SimEvent`; render in `drawPickups()` and handle in `handleEvent()` |
| Add a stunt | Detect in `Simulation.onLanding()` with a `PendingStunt`; extend `StuntKind` / `stuntLabel()`; handle the `stunt` event for FX, audio and toast |
| Add a sound | Add a method to `GameAudio` using `tone()` / `noiseBurst()`; call it from `handleEvent()` or a UI handler |
| Add a render effect | Add an `emit*()` method and particle kind in `renderer.ts`; wire it in `handleEvent()` |

---

## 12. Appendix — Tuning Reference (`TUNING`, `config.ts`)

| Group | Key values |
| --- | --- |
| Integration | `fixedDt = 1/60`, `maxFrameDt = 0.1`, `maxSubSteps = 8` |
| World | `gravity = 22`, `airDrag = 0.0022`, `angularDrag = 0.28`, `airStabilize = 4.2`, `takeoffPitchCap = 2.6`, `maxAngularSpeed = 11.5` |
| Chassis | `mass = 190`, `inertia = 112`, collision radius `0.05`, stiffness `130000`, damping `3600`, friction `0.65`, 7 collision points, `headLocal (−0.1, 0.8)`, `headRadius = 0.21` |
| Suspension | anchors `(±1.04, −0.1)`, `restLength = 0.58`, `travel = 0.28`, `stiffness = 18500`, `damping = 1150`, bump ×8, `wheelRadius = 0.44` |
| Drive | `engineForce = 5000`, `reverseFactor = 0.72`, `brakeFactor = 1.2`, `baseGrip = 0.98`, `rollingResistance = 0.008`, `baseMaxSpeed = 23`, `airTorque = 1700` |
| Fuel | `capacity = 100`, `burnPerSecond = 2.2`, `burnPerMeter = 0.045`, `canRefill = 22`, `lowFraction = 0.25`, `beepInterval = 1.0`, `stopSpeed = 0.8`, `stopDelay = 1.0` |
| Pickups | `coinValue = 10`, `coinRadius = 0.3`, `coinCollectRadius = 0.85`, `fuelRadius = 0.48`, `fuelCollectRadius = 1.05`, `coinCell = 30`, `fuelCell = 150`, `coinGroupChance = 0.86` |
| Stunts | `minAirTime = 0.26`, `landingGrace = 0.22`, `coinsPerFlip = 40`, `flipForgiveness = 0.5`, `bigAirTime = 1.3`, `bigAirBonus = 15` |
| Crash / Start | `crash.delay = 0.95`, `start.x = 4`, `start.yOffset = 0.06` |
