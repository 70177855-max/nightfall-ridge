import { EMPTY_UPGRADES, TUNING, getDerivedStats } from "./config";
import type { DerivedStats, Upgrades } from "./config";
import { pickupsInRange } from "./terrain";
import { createVehicle, headWorld, localToWorld, stepVehicle } from "./vehicle";
import type { Vehicle } from "./vehicle";

/* ------------------------------------------------------------------ */
/*  Simulation — fixed 60 Hz gameplay step, completely render-agnostic  */
/* ------------------------------------------------------------------ */

export type Phase = "playing" | "crashed" | "ended";
export type EndReason = "crash" | "fuel";
export type StuntKind = "backflip" | "frontflip" | "air";

export interface SimInput {
  gas: boolean;
  brake: boolean;
}

export type SimEvent =
  | { type: "coin"; x: number; y: number; value: number }
  | { type: "fuel"; x: number; y: number; amount: number; resumed: boolean }
  | { type: "lowfuel" }
  | { type: "outoffuel" }
  | { type: "takeoff"; x: number; y: number }
  | { type: "land"; impact: number; airTime: number; x: number; y: number }
  | {
      type: "stunt";
      kind: StuntKind;
      flips: number;
      coins: number;
      label: string;
      airTime: number;
      x: number;
      y: number;
    }
  | { type: "crash"; x: number; y: number; vx: number; vy: number }
  | { type: "end"; reason: EndReason };

interface PendingStunt {
  kind: StuntKind;
  flips: number;
  coins: number;
  label: string;
  airTime: number;
  timer: number;
}

const FLIP_WORDS = ["", "", "DOUBLE", "TRIPLE", "QUAD", "QUINTUPLE"];

export function stuntLabel(kind: StuntKind, flips: number): string {
  if (kind === "air") return "BIG AIR";
  const base = kind === "backflip" ? "BACKFLIP" : "FRONTFLIP";
  if (flips <= 1) return base;
  const prefix = flips < FLIP_WORDS.length ? FLIP_WORDS[flips] : `${flips}×`;
  return `${prefix} ${base}`;
}

export class Simulation {
  seed = 1;
  upgrades: Upgrades = { ...EMPTY_UPGRADES };
  stats: DerivedStats = getDerivedStats(EMPTY_UPGRADES);
  vehicle: Vehicle = createVehicle(1);

  phase: Phase = "playing";
  endReason: EndReason | null = null;
  outOfFuel = false;

  fuel: number = TUNING.fuel.capacity;
  maxFuel: number = TUNING.fuel.capacity;

  runCoins = 0;
  distance = 0;
  topSpeed = 0;
  time = 0;

  totalAirTime = 0;
  bestAir = 0;
  flips = 0;
  stunts = 0;

  collected = new Set<string>();

  private events: SimEvent[] = [];
  private input: SimInput = { gas: false, brake: false };
  private acc = 0;

  private stopTimer = 0;
  private crashTimer = 0;
  private beepTimer = 0.15;

  private airRot = 0;
  private airTimer = 0;
  private pendingStunt: PendingStunt | null = null;

  constructor(seed = 1, upgrades: Upgrades = EMPTY_UPGRADES) {
    this.reset(seed, upgrades);
  }

  /** Fresh run on a (possibly new) seed. */
  reset(seed: number, upgrades: Upgrades = this.upgrades): void {
    this.seed = seed >>> 0;
    this.upgrades = { ...upgrades };
    this.stats = getDerivedStats(this.upgrades);
    this.vehicle = createVehicle(this.seed);

    this.phase = "playing";
    this.endReason = null;
    this.outOfFuel = false;

    this.fuel = TUNING.fuel.capacity;
    this.maxFuel = TUNING.fuel.capacity;

    this.runCoins = 0;
    this.distance = 0;
    this.topSpeed = 0;
    this.time = 0;

    this.totalAirTime = 0;
    this.bestAir = 0;
    this.flips = 0;
    this.stunts = 0;

    this.collected = new Set();
    this.events = [];
    this.input = { gas: false, brake: false };
    this.acc = 0;

    this.stopTimer = 0;
    this.crashTimer = 0;
    this.beepTimer = 0.15;

    this.airRot = 0;
    this.airTimer = 0;
    this.pendingStunt = null;
  }

  /** Swap in freshly purchased upgrades without restarting the run. */
  applyUpgrades(upgrades: Upgrades): void {
    this.upgrades = { ...upgrades };
    this.stats = getDerivedStats(this.upgrades);
  }

  /** True while the engine can deliver torque (fuel left, still driving). */
  get engineOn(): boolean {
    return this.phase === "playing" && !this.outOfFuel;
  }

  get fuelFraction(): number {
    return Math.max(0, Math.min(1, this.fuel / this.maxFuel));
  }

  /** Advance the simulation by real elapsed seconds, in fixed 60 Hz steps. */
  advance(dtReal: number, input: SimInput): void {
    this.input.gas = input.gas;
    this.input.brake = input.brake;
    if (this.phase === "ended") return;

    const frame = Math.min(Math.max(dtReal, 0), TUNING.maxFrameDt);
    this.acc += frame;

    let steps = 0;
    while (this.acc >= TUNING.fixedDt && steps < TUNING.maxSubSteps) {
      this.step();
      this.acc -= TUNING.fixedDt;
      steps++;
      if ((this.phase as Phase) === "ended") {
        this.acc = 0;
        break;
      }
    }
    /* never let the accumulator snowball after a long hitch */
    if (steps >= TUNING.maxSubSteps) this.acc = Math.min(this.acc, TUNING.fixedDt);
  }

  /** Hand over all events queued since the last call. */
  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /* ---------------------------------------------------------------- */

  private step(): void {
    const dt = TUNING.fixedDt;
    const v = this.vehicle;
    const playing = this.phase === "playing";
    const engineOn = playing && !this.outOfFuel;
    const gas = playing && this.input.gas ? 1 : 0;
    const brake = playing && this.input.brake ? 1 : 0;

    const prevAirborne = v.airborne;
    const prevVy = v.vy;
    const prevX = v.x;

    const headHit = stepVehicle(v, { gas, brake, engineOn }, this.stats, this.seed, dt);

    if (playing) {
      this.time += dt;

      /* ---- fuel burn over time and distance ---- */
      if (!this.outOfFuel) {
        const dx = Math.max(0, v.x - prevX);
        this.fuel -= TUNING.fuel.burnPerSecond * dt + TUNING.fuel.burnPerMeter * dx;
        if (this.fuel <= 0) {
          this.fuel = 0;
          this.outOfFuel = true;
          this.stopTimer = 0;
          this.events.push({ type: "outoffuel" });
        }
      }

      /* ---- low fuel warning beep ---- */
      const low = !this.outOfFuel && this.fuel <= this.maxFuel * TUNING.fuel.lowFraction;
      if (low) {
        this.beepTimer -= dt;
        if (this.beepTimer <= 0) {
          this.events.push({ type: "lowfuel" });
          this.beepTimer = TUNING.fuel.beepInterval;
        }
      } else {
        this.beepTimer = 0.15;
      }

      /* ---- pickups ---- */
      this.collectPickups();

      /* ---- progress ---- */
      const dist = v.x - TUNING.start.x;
      if (dist > this.distance) this.distance = dist;
      const sp = Math.hypot(v.vx, v.vy);
      if (sp > this.topSpeed) this.topSpeed = sp;

      /* ---- airtime, rotation and landings ---- */
      if (v.airborne) {
        if (!prevAirborne) {
          /* a clean takeoff finalizes any pending landing bonus */
          this.resolvePendingStunt();
          this.airRot = 0;
          this.airTimer = 0;
          this.events.push({ type: "takeoff", x: v.x, y: v.y });
        }
        this.airRot += v.angVel * dt;
        this.airTimer += dt;
        this.totalAirTime += dt;
        if (this.airTimer > this.bestAir) this.bestAir = this.airTimer;
      } else if (prevAirborne) {
        this.onLanding(prevVy);
      }

      if (headHit) {
        this.triggerCrash();
      } else {
        /* landing grace: a flip only pays out if the car survives it */
        if (this.pendingStunt) {
          this.pendingStunt.timer -= dt;
          if (this.pendingStunt.timer <= 0) this.resolvePendingStunt();
        }

        /* ---- out of fuel: coast to a stop, or resume if rescued ---- */
        if (this.outOfFuel) {
          const coastSpeed = Math.hypot(v.vx, v.vy);
          if (coastSpeed < TUNING.fuel.stopSpeed) this.stopTimer += dt;
          else this.stopTimer = 0;
          if (this.stopTimer >= TUNING.fuel.stopDelay) this.end("fuel");
        }
      }
    } else if (this.phase === "crashed") {
      this.crashTimer -= dt;
      if (this.crashTimer <= 0) this.end("crash");
    }
  }

  private collectPickups(): void {
    const v = this.vehicle;
    const cands = pickupsInRange(this.seed, v.x - 8, v.x + 10, this.collected);
    if (cands.length === 0) return;

    /* the car "body" is a few circles: COM, nose, tail, roll cage */
    const pts = [
      { x: v.x, y: v.y },
      localToWorld(v, 1.12, 0.05),
      localToWorld(v, -1.12, 0.05),
      localToWorld(v, 0, 0.7),
    ];

    for (const p of cands) {
      if (p.kind === "fuel" && this.fuel > this.maxFuel - 1) continue;
      const r =
        p.kind === "coin"
          ? TUNING.pickups.coinCollectRadius
          : TUNING.pickups.fuelCollectRadius;
      const r2 = r * r;
      let hit = false;
      for (const q of pts) {
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        if (dx * dx + dy * dy <= r2) {
          hit = true;
          break;
        }
      }
      if (!hit) continue;

      this.collected.add(p.id);
      if (p.kind === "coin") {
        this.runCoins += p.value;
        this.events.push({ type: "coin", x: p.x, y: p.y, value: p.value });
      } else {
        const before = this.fuel;
        this.fuel = Math.min(this.maxFuel, this.fuel + p.value);
        const amount = this.fuel - before;
        const resumed = this.outOfFuel && this.fuel > 0;
        if (resumed) {
          this.outOfFuel = false;
          this.stopTimer = 0;
        }
        this.events.push({ type: "fuel", x: p.x, y: p.y, amount, resumed });
      }
    }
  }

  private onLanding(prevVy: number): void {
    const v = this.vehicle;
    const airTime = this.airTimer;
    this.airTimer = 0;

    const impact = Math.max(0, -prevVy) + Math.abs(v.angVel) * 0.2;
    this.events.push({ type: "land", impact, airTime, x: v.x, y: v.y });

    if (airTime < TUNING.stunts.minAirTime) return;

    const rot = this.airRot;
    const st = TUNING.stunts;
    const flips = Math.floor((Math.abs(rot) + st.flipForgiveness) / (Math.PI * 2));

    if (flips >= 1) {
      const kind: StuntKind = rot > 0 ? "backflip" : "frontflip";
      const coins = Math.round(st.coinsPerFlip * flips * (1 + 0.5 * (flips - 1)));
      this.pendingStunt = {
        kind,
        flips,
        coins,
        label: stuntLabel(kind, flips),
        airTime,
        timer: st.landingGrace,
      };
    } else if (airTime >= st.bigAirTime) {
      this.pendingStunt = {
        kind: "air",
        flips: 0,
        coins: st.bigAirBonus,
        label: "BIG AIR",
        airTime,
        timer: st.landingGrace,
      };
    }
  }

  private resolvePendingStunt(): void {
    const p = this.pendingStunt;
    if (!p) return;
    this.pendingStunt = null;
    const v = this.vehicle;
    this.stunts += 1;
    this.flips += p.flips;
    this.runCoins += p.coins;
    this.events.push({
      type: "stunt",
      kind: p.kind,
      flips: p.flips,
      coins: p.coins,
      label: p.label,
      airTime: p.airTime,
      x: v.x,
      y: v.y + 1.3,
    });
  }

  private triggerCrash(): void {
    const v = this.vehicle;
    this.phase = "crashed";
    this.endReason = "crash";
    this.crashTimer = TUNING.crash.delay;
    this.pendingStunt = null;
    this.stopTimer = 0;
    const h = headWorld(v);
    this.events.push({ type: "crash", x: h.x, y: h.y, vx: v.vx, vy: v.vy });
  }

  private end(reason: EndReason): void {
    if (this.phase === "ended") return;
    this.phase = "ended";
    this.endReason = reason;
    this.pendingStunt = null;
    this.events.push({ type: "end", reason });
  }
}
