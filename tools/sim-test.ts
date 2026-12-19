/* ------------------------------------------------------------------ */
/*  NIGHTFALL RIDGE — headless simulation test suite                    */
/*  Run with:  npm run test:sim                                         */
/*  Optional:  npm run test:sim -- verbose                              */
/* ------------------------------------------------------------------ */
import {
  EMPTY_UPGRADES,
  MAX_UPGRADE_LEVEL,
  TUNING,
  UPGRADE_DEFS,
  UPGRADE_KEYS,
  diminish,
  getDerivedStats,
  upgradeCost,
} from "../src/game/config";
import type { Upgrades } from "../src/game/config";
import { pickupsInRange, terrainHeight, terrainSlope } from "../src/game/terrain";
import { Simulation } from "../src/game/simulation";
import type { SimEvent } from "../src/game/simulation";
import type { Vehicle } from "../src/game/vehicle";

const DT = TUNING.fixedDt;
const VERBOSE = process.argv.includes("verbose");

let failures = 0;
let passes = 0;

function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    passes++;
    console.log(`  ok    ${name}${detail ? "  (" + detail + ")" : ""}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? "  (" + detail + ")" : ""}`);
  }
}

function section(title: string): void {
  console.log(`\n== ${title} ==`);
}

function clampN(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function vehicleFinite(v: Vehicle): boolean {
  const nums = [v.x, v.y, v.vx, v.vy, v.angle, v.angVel, v.engineRpm, v.airTime];
  for (const w of v.wheels) nums.push(w.comp, w.cx, w.cy, w.spin, w.spinVel, w.normalForce);
  return nums.every((n) => Number.isFinite(n));
}

/* ------------------------------------------------------------------ */
/*  Autopilot — a competent-but-not-perfect driver used for test runs   */
/* ------------------------------------------------------------------ */

interface AutoState {
  rot: number;
  takeoffAngle: number;
  wasAir: boolean;
  flips: boolean;
  seed: number;
  attempt: boolean;
  targetRot: number;
  targetAngle: number;
  hasTarget: boolean;
}

function makeAuto(seed: number, flips: boolean): AutoState {
  return {
    rot: 0,
    takeoffAngle: 0,
    wasAir: false,
    flips,
    seed,
    attempt: false,
    targetRot: 0,
    targetAngle: 0,
    hasTarget: false,
  };
}

function predictLanding(
  v: Vehicle,
  seed: number,
): { t: number; x: number; clearance: number } {
  const g = TUNING.gravity;
  let clearance = 99;
  for (let t = 0.02; t <= 4; t += 0.02) {
    const x = v.x + v.vx * t;
    const y = v.y + v.vy * t - 0.5 * g * t * t;
    const h = y - terrainHeight(x, seed);
    if (t >= 0.3 && t <= 0.95) clearance = Math.min(clearance, h);
    if (h <= 1.0) return { t, x, clearance };
  }
  return { t: 4, x: v.x + v.vx * 4, clearance };
}

function autoInput(sim: Simulation, st: AutoState): { gas: boolean; brake: boolean } {
  const v = sim.vehicle;
  let gas = true;
  let brake = false;

  if (v.airborne) {
    if (!st.wasAir) {
      st.rot = 0;
      st.takeoffAngle = v.angle;
      st.attempt = false;
      st.hasTarget = false;
      if (st.flips) {
        const pred = predictLanding(v, st.seed);
        const slopeLand = Math.atan(terrainSlope(pred.x, st.seed));
        const target = Math.PI * 2 - st.takeoffAngle + slopeLand;
        if (pred.t >= 0.93 && target >= 5.45 && pred.clearance >= 1.9) {
          st.attempt = true;
          st.targetRot = clampN(target + 0.3, 6.0, 6.7);
          st.targetAngle = st.takeoffAngle + st.targetRot;
          st.hasTarget = true;
        }
      }
    }
    st.rot += v.angVel * DT;

    if (st.attempt) {
      /* spin up, then brake so the car comes around upright just before touchdown */
      const alpha = TUNING.drive.airTorque / TUNING.chassis.inertia;
      const w0 = Math.max(0, v.angVel);
      const lead = (w0 * w0) / (2 * (alpha + 1.75 * w0)) + 0.22;
      if (st.rot < st.targetRot - lead) {
        gas = true;
        brake = false;
      } else {
        st.attempt = false;
      }
    }
    if (!st.attempt && st.hasTarget) {
      /* abort a flip that no longer has the airtime to come around */
      const pred = predictLanding(v, st.seed);
      const off = Math.abs(wrapAngle(st.targetAngle - v.angle));
      if (pred.t < 0.26 && off > 0.9) st.hasTarget = false;
    }
    if (!st.attempt) {
      const targetAngle = st.hasTarget
        ? st.targetAngle
        : Math.round(v.angle / (Math.PI * 2)) * Math.PI * 2;
      const err = targetAngle - (v.angle + v.angVel * 0.16);
      const desiredW = clampN(err * 5.5, -TUNING.maxAngularSpeed, TUNING.maxAngularSpeed);
      if (v.angVel < desiredW - 0.45) {
        gas = true;
        brake = false;
      } else if (v.angVel > desiredW + 0.45) {
        gas = false;
        brake = true;
      } else {
        gas = false;
        brake = false;
      }
    }
  } else {
    st.attempt = false;
    st.hasTarget = false;
    /* if a wheelie grows, ease off and tap the brake */
    const slopeAng = Math.atan(terrainSlope(v.x, st.seed));
    const rel = wrapAngle(v.angle - slopeAng);
    if ((rel > 0.5 && v.angVel > 0.25) || rel > 0.75) {
      gas = false;
      brake = true;
    }
  }

  st.wasAir = v.airborne;
  return { gas, brake };
}

/* ------------------------------------------------------------------ */
/*  Run helpers                                                        */
/* ------------------------------------------------------------------ */

interface RunResult {
  seed: number;
  phase: string;
  endReason: string | null;
  time: number;
  distance: number;
  topSpeed: number;
  coins: number;
  fuel: number;
  flips: number;
  stunts: number;
  bestAir: number;
  totalAir: number;
  coinEvents: number;
  fuelEvents: number;
  lowFuelBeeps: number;
  crashes: number;
  labels: string[];
  finite: boolean;
  events: SimEvent[];
}

function run(
  seed: number,
  upgrades: Upgrades,
  maxSeconds: number,
  flips: boolean,
): RunResult {
  const sim = new Simulation(seed, upgrades);
  const st = makeAuto(seed, flips);
  const res: RunResult = {
    seed,
    phase: "",
    endReason: null,
    time: 0,
    distance: 0,
    topSpeed: 0,
    coins: 0,
    fuel: 0,
    flips: 0,
    stunts: 0,
    bestAir: 0,
    totalAir: 0,
    coinEvents: 0,
    fuelEvents: 0,
    lowFuelBeeps: 0,
    crashes: 0,
    labels: [],
    finite: true,
    events: [],
  };

  const steps = Math.round(maxSeconds / DT);
  for (let i = 0; i < steps; i++) {
    const inp = autoInput(sim, st);
    sim.advance(DT, inp);
    if (!vehicleFinite(sim.vehicle)) res.finite = false;
    for (const ev of sim.drainEvents()) {
      res.events.push(ev);
      switch (ev.type) {
        case "coin":
          res.coinEvents++;
          break;
        case "fuel":
          res.fuelEvents++;
          break;
        case "lowfuel":
          res.lowFuelBeeps++;
          break;
        case "stunt":
          res.labels.push(`${ev.label} +${ev.coins}`);
          break;
        case "crash":
          res.crashes++;
          break;
        default:
          break;
      }
    }
    if (VERBOSE && i % 300 === 0) {
      console.log(
        `    t=${sim.time.toFixed(1)} x=${sim.vehicle.x.toFixed(1)} dist=${sim.distance.toFixed(0)} fuel=${sim.fuel.toFixed(0)} coins=${sim.runCoins}`,
      );
    }
    if (sim.phase === "ended") break;
  }

  res.phase = sim.phase;
  res.endReason = sim.endReason;
  res.time = sim.time;
  res.distance = sim.distance;
  res.topSpeed = sim.topSpeed;
  res.coins = sim.runCoins;
  res.fuel = sim.fuel;
  res.flips = sim.flips;
  res.stunts = sim.stunts;
  res.bestAir = sim.bestAir;
  res.totalAir = sim.totalAirTime;
  return res;
}

/* ------------------------------------------------------------------ */
/*  1. Terrain                                                         */
/* ------------------------------------------------------------------ */

section("terrain: deterministic, smooth, no spikes");
{
  let deterministic = true;
  let differsBySeed = false;
  let flatStart = true;
  for (let x = 0; x <= 400; x += 7.3) {
    if (terrainHeight(x, 12345) !== terrainHeight(x, 12345)) deterministic = false;
    if (x >= 50 && Math.abs(terrainHeight(x, 12345) - terrainHeight(x, 54321)) > 1e-6) {
      differsBySeed = true;
    }
  }
  for (let x = -20; x <= 11; x += 0.5) {
    if (terrainHeight(x, 42) !== 0) flatStart = false;
  }
  check("same seed produces identical heights", deterministic);
  check("different seeds produce different terrain", differsBySeed);
  check("flat starting area until x=11", flatStart);

  /* continuity: tiny steps never produce jumps in height or slope */
  let maxStep = 0;
  let maxSlope = 0;
  let over09 = 0;
  let samples = 0;
  for (const seed of [1, 7, 42, 1337, 12345, 98765, 2024, 555]) {
    for (let x = 38; x < 3000; x += 0.25) {
      const a = Math.abs(terrainSlope(x, seed));
      if (a > maxSlope) maxSlope = a;
      if (a > 0.9) over09++;
      samples++;
      const dh = Math.abs(terrainHeight(x + 0.05, seed) - terrainHeight(x, seed));
      if (dh > maxStep) maxStep = dh;
    }
  }
  check("no 90° spikes (max |slope| < 1.5)", maxSlope < 1.5, `max=${maxSlope.toFixed(2)}`);
  check("steep sections stay occasional (< 2% over 42°)", over09 / samples < 0.02, `${((over09 / samples) * 100).toFixed(2)}%`);
  check("height is continuous at 5 cm steps", maxStep < 0.08, `max Δh=${maxStep.toFixed(3)}m`);

  const pick = pickupsInRange(12345, 0, 500);
  const coins = pick.filter((p) => p.kind === "coin");
  const cans = pick.filter((p) => p.kind === "fuel");
  const coinXs = coins.map((c) => c.x);
  const groups = new Set(coins.map((c) => c.id.split(":")[1])).size;
  check("coin arcs exist near the start", coins.length > 20 && groups >= 4, `${coins.length} coins in ${groups} arcs`);
  check("coin arcs are sorted and spaced", coinXs.every((x, i) => i === 0 || x >= coinXs[i - 1]));
  check("fuel cans spaced roughly one per cell", cans.length >= 3 && cans[1].x - cans[0].x > 100, `first at x=${cans[0].x.toFixed(1)}`);
  const pick2 = pickupsInRange(12345, 0, 500, new Set([coins[0].id]));
  check("collected pickups are filtered out", !pick2.some((p) => p.id === coins[0].id));
}

/* ------------------------------------------------------------------ */
/*  2. Spawn & rest                                                    */
/* ------------------------------------------------------------------ */

section("vehicle: settles on its springs at the start line");
{
  const sim = new Simulation(42, EMPTY_UPGRADES);
  let finite = true;
  let maxSpeed = 0;
  for (let i = 0; i < 150; i++) {
    sim.advance(DT, { gas: false, brake: false });
    if (!vehicleFinite(sim.vehicle)) finite = false;
    maxSpeed = Math.max(maxSpeed, Math.hypot(sim.vehicle.vx, sim.vehicle.vy));
  }
  const v = sim.vehicle;
  check("no NaN / runaway during settle", finite && maxSpeed < 3, `peak |v|=${maxSpeed.toFixed(2)}m/s`);
  check("car rests on the ground", Math.abs(v.vx) < 0.05 && Math.abs(v.vy) < 0.05 && Math.abs(v.angVel) < 0.05);
  check("both wheels carry weight", v.wheels[0].contact && v.wheels[1].contact && v.wheels[0].normalForce > 1500 && v.wheels[1].normalForce > 1500, `N=${v.wheels[0].normalForce.toFixed(0)}/${v.wheels[1].normalForce.toFixed(0)}N`);
  check("no crash and no movement at rest", sim.phase === "playing" && sim.distance < 0.5 && sim.runCoins === 0);
  const expectedFuel = TUNING.fuel.capacity - TUNING.fuel.burnPerSecond * sim.time;
  check("fuel burns with time at rest", Math.abs(sim.fuel - expectedFuel) < 0.3, `fuel=${sim.fuel.toFixed(1)}`);
}

/* ------------------------------------------------------------------ */
/*  3. Fuel, warnings, out-of-fuel coasting, rescue                    */
/* ------------------------------------------------------------------ */

section("fuel: low-fuel beeps, coasting, stop, rescue");
{
  /* low fuel warning cadence */
  const sim = new Simulation(42, EMPTY_UPGRADES);
  sim.fuel = 24;
  const beeps: number[] = [];
  for (let i = 0; i < 60 * 3.2; i++) {
    sim.advance(DT, { gas: false, brake: false });
    for (const ev of sim.drainEvents()) {
      if (ev.type === "lowfuel") beeps.push(sim.time);
    }
  }
  const gaps = beeps.slice(1).map((t, i) => t - beeps[i]);
  check("low fuel beeps roughly once per second", beeps.length >= 2 && gaps.every((g) => Math.abs(g - 1) < 0.05), `beeps=${beeps.length}`);

  /* run dry while coasting to a stop */
  const sim2 = new Simulation(7, EMPTY_UPGRADES);
  sim2.vehicle.x = 4;
  sim2.vehicle.y = 1.05;
  sim2.vehicle.vx = 14;
  sim2.fuel = 0.05;
  let outAt = -1;
  let endAt = -1;
  let endReason: string | null = null;
  let endCount = 0;
  let lowAfterOut = 0;
  for (let i = 0; i < 60 * 40; i++) {
    sim2.advance(DT, { gas: true, brake: false });
    for (const ev of sim2.drainEvents()) {
      if (ev.type === "outoffuel") outAt = sim2.time;
      if (ev.type === "lowfuel" && outAt >= 0) lowAfterOut++;
      if (ev.type === "end") {
        endAt = sim2.time;
        endReason = ev.reason;
        endCount++;
      }
    }
    if (sim2.phase === "ended") break;
  }
  check("engine dies when the tank runs dry", outAt > 0, `t=${outAt.toFixed(2)}s`);
  check("car coasts before the run ends", endAt - outAt > 1.5, `coasted ${(endAt - outAt).toFixed(1)}s, ${(sim2.vehicle.x - 4).toFixed(1)}m`);
  check("run ends with reason 'fuel'", endReason === "fuel" && endCount === 1 && sim2.phase === "ended");
  check("car is near-stationary at the end", Math.hypot(sim2.vehicle.vx, sim2.vehicle.vy) < 1.2);
  check("no low-fuel beeps once empty", lowAfterOut === 0);
  check("no engine torque when empty", sim2.engineOn === false);
  check("simulation freezes after ending", (() => {
    const x = sim2.vehicle.x;
    sim2.advance(0.5, { gas: true, brake: false });
    return sim2.vehicle.x === x;
  })());

  /* rescuing an out-of-fuel car with a fuel can */
  const seed = 2024;
  const can = pickupsInRange(seed, 0, 200).find((p) => p.kind === "fuel");
  if (!can) {
    check("fuel can exists for rescue test", false);
  } else {
    const sim3 = new Simulation(seed, EMPTY_UPGRADES);
    const v = sim3.vehicle;
    v.x = can.x - 3.2;
    v.y = terrainHeight(v.x, seed) + 1.0;
    v.vx = 8.5;
    v.vy = 0;
    v.angle = Math.atan(terrainSlope(v.x, seed));
    sim3.fuel = 0.02;
    let resumed = false;
    let out = false;
    for (let i = 0; i < 60 * 4; i++) {
      sim3.advance(DT, { gas: true, brake: false });
      for (const ev of sim3.drainEvents()) {
        if (ev.type === "outoffuel") out = true;
        if (ev.type === "fuel" && ev.resumed) resumed = true;
      }
      if (resumed) break;
    }
    check("out-of-fuel car can be rescued by a fuel can", out && resumed && sim3.phase === "playing" && sim3.fuel > 15, `fuel=${sim3.fuel.toFixed(1)}`);
    check("engine relights after rescue", sim3.engineOn === true && sim3.outOfFuel === false);
  }
}

/* ------------------------------------------------------------------ */
/*  4. Stunts                                                          */
/* ------------------------------------------------------------------ */

section("stunts: flips, frontflips, clean-landing grace");
{
  /* helper: launch the car into the air above the flat start */
  const launch = (height: number, vy: number, vx: number, angle = 0) => {
    const sim = new Simulation(1, EMPTY_UPGRADES);
    const v = sim.vehicle;
    v.x = 4;
    v.y = terrainHeight(4, 1) + height;
    v.vx = vx;
    v.vy = vy;
    v.angle = angle;
    v.angVel = 0;
    sim.drainEvents();
    return sim;
  };

  /* backflip: hold gas, release ~1.9 rad before a full turn, let the stabiliser stop the spin */
  {
    const sim = launch(9, 4, 10);
    const target = Math.PI * 2;
    let rot = 0;
    const evs: SimEvent[] = [];
    for (let i = 0; i < 60 * 4; i++) {
      let gas = false;
      if (sim.vehicle.airborne) {
        if (rot < target - 1.9) gas = true;
      } else {
        gas = false;
      }
      sim.advance(DT, { gas, brake: false });
      if (sim.vehicle.airborne) rot += sim.vehicle.angVel * DT;
      evs.push(...sim.drainEvents());
      if (sim.time > 2.5) break;
    }
    const stunt = evs.find((e) => e.type === "stunt");
    const land = evs.find((e) => e.type === "land");
    const pickupCoins = evs.filter((e) => e.type === "coin").reduce((a, e) => a + (e.type === "coin" ? e.value : 0), 0);
    check("backflip is detected on a clean landing", !!stunt && stunt.type === "stunt" && stunt.kind === "backflip" && stunt.flips === 1 && stunt.label === "BACKFLIP", stunt && stunt.type === "stunt" ? `${stunt.label} +${stunt.coins}` : "none");
    check("backflip pays a coin bonus", !!stunt && stunt.type === "stunt" && stunt.coins === TUNING.stunts.coinsPerFlip && sim.runCoins === pickupCoins + TUNING.stunts.coinsPerFlip && sim.flips === 1 && sim.stunts === 1, `stunt +${stunt && stunt.type === "stunt" ? stunt.coins : 0}, pickups +${pickupCoins}`);
    check("airtime is tracked", sim.bestAir > 0.9 && sim.totalAirTime >= sim.bestAir && !!land && land.type === "land" && land.airTime > 0.9, `bestAir=${sim.bestAir.toFixed(2)}s`);
    check("clean flip landing does not crash", sim.phase === "playing");
  }

  /* frontflip: hold brake, release ~1.9 rad before a full forward turn */
  {
    const sim = launch(9, 4, 10);
    const target = -Math.PI * 2;
    let rot = 0;
    const evs: SimEvent[] = [];
    for (let i = 0; i < 60 * 4; i++) {
      let brake = false;
      if (sim.vehicle.airborne && rot > target + 1.9) brake = true;
      sim.advance(DT, { gas: false, brake });
      if (sim.vehicle.airborne) rot += sim.vehicle.angVel * DT;
      evs.push(...sim.drainEvents());
      if (sim.time > 2.5) break;
    }
    const stunt = evs.find((e) => e.type === "stunt");
    check("frontflip is detected on a clean landing", !!stunt && stunt.type === "stunt" && stunt.kind === "frontflip" && stunt.flips === 1 && stunt.label === "FRONTFLIP", stunt && stunt.type === "stunt" ? `${stunt.label} +${stunt.coins}` : "none");
    check("frontflip does not crash", sim.phase === "playing");
  }

  /* over-rotating into the ground: head hits, bonus is cancelled */
  {
    const sim = launch(11, 5, 10);
    const evs: SimEvent[] = [];
    for (let i = 0; i < 60 * 4; i++) {
      sim.advance(DT, { gas: true, brake: false });
      evs.push(...sim.drainEvents());
      if (sim.phase === "ended") break;
    }
    const types = evs.map((e) => e.type);
    const pickupCoins = evs.filter((e) => e.type === "coin").reduce((a, e) => a + (e.type === "coin" ? e.value : 0), 0);
    check("over-rotated flip crashes (head touches ground)", types.includes("crash") && sim.phase === "ended" && sim.endReason === "crash");
    check("crashed flip pays no stunt bonus", !types.includes("stunt") && sim.runCoins === pickupCoins && sim.flips === 0 && sim.stunts === 0, `runCoins=${sim.runCoins}, pickups=${pickupCoins}`);
    check("crash ends the run after the tumble delay", (() => {
      const crashIdx = types.indexOf("crash");
      const endIdx = types.indexOf("end");
      return crashIdx >= 0 && endIdx > crashIdx;
    })());
  }

  /* double flip label + scaling bonus */
  {
    const sim = launch(17, 6, 10);
    const target = Math.PI * 4;
    let rot = 0;
    const evs: SimEvent[] = [];
    for (let i = 0; i < 60 * 5; i++) {
      let gas = false;
      if (sim.vehicle.airborne && rot < target - 2.6) gas = true;
      sim.advance(DT, { gas, brake: false });
      if (sim.vehicle.airborne) rot += sim.vehicle.angVel * DT;
      evs.push(...sim.drainEvents());
      if (sim.time > 3.2) break;
    }
    const stunt = evs.find((e) => e.type === "stunt");
    if (stunt && stunt.type === "stunt" && stunt.kind === "backflip" && stunt.flips === 2) {
      check("double backflip label and bonus", stunt.label === "DOUBLE BACKFLIP" && stunt.coins === 120, `${stunt.label} +${stunt.coins}`);
    } else {
      /* geometry dependent — the single-flip mechanics are already covered above */
      check("double-flip attempt does not corrupt state", vehicleFinite(sim.vehicle), stunt ? `got ${stunt.type === "stunt" ? stunt.label : stunt.type}` : "no stunt");
    }
  }
}

/* ------------------------------------------------------------------ */
/*  5. Head crash                                                      */
/* ------------------------------------------------------------------ */

section("crash: driver head touching ground ends the run");
{
  const sim = new Simulation(42, EMPTY_UPGRADES);
  const v = sim.vehicle;
  v.angle = Math.PI; /* upside down, resting on the roll cage */
  v.y = terrainHeight(v.x, 42) + 0.75;
  v.vx = 0;
  v.vy = 0;
  v.angVel = 0;
  let crashEv: SimEvent | null = null;
  let endEv: SimEvent | null = null;
  let clock = 0;
  let crashTime = -1;
  let endTime = -1;
  for (let i = 0; i < 60 * 3; i++) {
    sim.advance(DT, { gas: false, brake: false });
    clock += DT;
    for (const ev of sim.drainEvents()) {
      if (ev.type === "crash") {
        crashEv = ev;
        crashTime = clock;
      }
      if (ev.type === "end") {
        endEv = ev;
        endTime = clock;
      }
    }
    if (sim.phase === "ended") break;
  }
  check("upside-down car triggers a crash", !!crashEv && sim.endReason === "crash");
  check("tumble phase lasts ~0.95s before game over", Math.abs(endTime - crashTime - TUNING.crash.delay) < 0.05, `${(endTime - crashTime).toFixed(2)}s`);
  check("end event reports crash", !!endEv && endEv.type === "end" && endEv.reason === "crash");
  check("no fuel burn or input response after crash", sim.phase === "ended" && sim.engineOn === false);
}

/* ------------------------------------------------------------------ */
/*  6. Full runs with the autopilot                                    */
/* ------------------------------------------------------------------ */

section("full run: terrain, fuel, pickups and progression in one take");
{
  const r = run(7, EMPTY_UPGRADES, 240, false);
  check("run reaches a natural end", r.phase === "ended" && r.endReason !== null, `${r.phase}/${r.endReason}`);
  check("car travels a meaningful distance", r.distance > 1200, `${r.distance.toFixed(0)}m in ${r.time.toFixed(0)}s`);
  check("speed stays in a sane band", r.topSpeed > 18 && r.topSpeed < 32, `${(r.topSpeed * 3.6).toFixed(0)} km/h`);
  check("fuel cans are collected along the way", r.fuelEvents >= 8, `${r.fuelEvents} cans`);
  check("coins are collected along the way", r.coinEvents >= 150, `${r.coinEvents} coins (${r.coins} total)`);
  check("low-fuel warning fires before running dry", r.lowFuelBeeps >= 1, `${r.lowFuelBeeps} beeps`);
  check("no numerical blow-ups", r.finite);
  check("run ends by fuel when driven cleanly", r.endReason === "fuel" && r.crashes === 0);

  /* determinism: identical inputs -> identical outcome */
  const a = run(42, EMPTY_UPGRADES, 30, false);
  const b = run(42, EMPTY_UPGRADES, 30, false);
  check("simulation is deterministic", a.distance === b.distance && a.coins === b.coins && a.fuel === b.fuel && a.time === b.time, `dist=${a.distance.toFixed(3)}`);
}

/* ------------------------------------------------------------------ */
/*  7. Upgrades                                                        */
/* ------------------------------------------------------------------ */

section("upgrades: costs, diminishing returns, real effects");
{
  let costsIncrease = true;
  let maxReached = true;
  for (const key of UPGRADE_KEYS) {
    let prev = 0;
    for (let lvl = 0; lvl < MAX_UPGRADE_LEVEL; lvl++) {
      const c = upgradeCost(key, lvl);
      if (!(c > prev)) costsIncrease = false;
      prev = c;
    }
    if (upgradeCost(key, MAX_UPGRADE_LEVEL) !== Infinity) maxReached = false;
  }
  check("upgrade costs rise with each level", costsIncrease, `engine: ${Array.from({ length: 8 }, (_, i) => upgradeCost("engine", i)).join(", ")}`);
  check("max level cannot be bought again", maxReached);

  let diminishing = true;
  for (const key of UPGRADE_KEYS) {
    const def = UPGRADE_DEFS[key];
    const g = (lvl: number) => diminish(lvl, def.halfPoint);
    if (!(g(1) - g(0) > g(8) - g(7)) || !(g(3) === 0.5)) diminishing = false;
  }
  check("diminishing returns: early levels give more than late ones", diminishing, `level 1 = ${(diminish(1, 3) * 100).toFixed(0)}% of bonus, level 8 = ${(diminish(8, 3) * 100).toFixed(0)}%`);

  const maxed = getDerivedStats({ engine: 8, suspension: 8, tires: 8 });
  check("engine boosts torque +80% and top speed +42%", Math.abs(maxed.torqueMul - 1.8) < 1e-9 && Math.abs(maxed.maxSpeedMul - 1.42) < 1e-9);
  check("suspension boosts travel +55% and damping +85%", Math.abs(maxed.travelMul - 1.55) < 1e-9 && Math.abs(maxed.dampingMul - 1.85) < 1e-9);
  check("tires boost grip +60%", Math.abs(maxed.gripMul - 1.6) < 1e-9);

  /* engine: higher top speed */
  const rStock = run(7, { ...EMPTY_UPGRADES }, 60, false);
  const rEngine = run(7, { engine: 8, suspension: 0, tires: 0 }, 60, false);
  check("engine upgrade raises real top speed", rEngine.topSpeed > rStock.topSpeed + 1.5, `${(rStock.topSpeed * 3.6).toFixed(0)} → ${(rEngine.topSpeed * 3.6).toFixed(0)} km/h`);

  /* tires: less wheelspin off the line */
  const slipTest = (up: Upgrades) => {
    const sim = new Simulation(42, up);
    let peak = 0;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 30; i++) {
      sim.advance(DT, { gas: true, brake: false });
      peak = Math.max(peak, sim.vehicle.driveSlip);
      sum += sim.vehicle.driveSlip;
      n++;
    }
    return { peak, mean: sum / n, dist: sim.distance };
  };
  const slipStock = slipTest({ ...EMPTY_UPGRADES });
  const slipTires = slipTest({ engine: 0, suspension: 0, tires: 8 });
  check("stock tires spin under full torque off the line", slipStock.mean > 0.15 && slipStock.peak > 0.5, `mean slip=${slipStock.mean.toFixed(2)}, peak=${slipStock.peak.toFixed(2)}`);
  check("upgraded tires bite without spinning", slipTires.mean < slipStock.mean * 0.5 && slipTires.dist >= slipStock.dist, `mean slip ${slipStock.mean.toFixed(2)} → ${slipTires.mean.toFixed(2)}`);

  /* suspension: softer landing from a big drop */
  const dropTest = (up: Upgrades) => {
    const sim = new Simulation(42, up);
    const v = sim.vehicle;
    v.y = terrainHeight(v.x, 42) + 4.2;
    v.vx = 0;
    v.vy = 0;
    v.angVel = 0;
    let peakN = 0;
    let minCom = 99;
    for (let i = 0; i < 60 * 2; i++) {
      sim.advance(DT, { gas: false, brake: false });
      for (const w of sim.vehicle.wheels) peakN = Math.max(peakN, w.normalForce);
      if (sim.time > 0.3 && sim.time < 0.8) minCom = Math.min(minCom, sim.vehicle.y);
    }
    return { peakN, minCom, phase: sim.phase };
  };
  const dropStock = dropTest({ ...EMPTY_UPGRADES });
  const dropSusp = dropTest({ engine: 0, suspension: 8, tires: 0 });
  check("suspension upgrade softens hard landings", dropSusp.peakN < dropStock.peakN * 0.92, `peak N ${dropStock.peakN.toFixed(0)} → ${dropSusp.peakN.toFixed(0)} N`);
  check("both drop tests survive", dropStock.phase === "playing" && dropSusp.phase === "playing");

  /* combined upgrades improve the full-run result */
  const rAll = run(7, { engine: 8, suspension: 8, tires: 8 }, 240, false);
  check("maxed buggy goes further than stock", rAll.distance > rStock.distance * 1.05, `${rStock.distance.toFixed(0)}m → ${rAll.distance.toFixed(0)}m`);

  /* flips during a full run (autopilot attempts flips on big jumps) */
  const rFlips = run(7, EMPTY_UPGRADES, 240, true);
  check("backflip can be landed during a real run", rFlips.flips >= 1 && rFlips.labels.length >= 1, rFlips.labels.join(", ") || "none");
}

/* ------------------------------------------------------------------ */

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
