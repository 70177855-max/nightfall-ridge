/* ------------------------------------------------------------------ */
/*  NIGHTFALL RIDGE — tuning, upgrades & derived stats                 */
/*  Every number a designer might want to twist lives in this file.    */
/* ------------------------------------------------------------------ */

export interface Vec2 {
  x: number;
  y: number;
}

export type UpgradeKey = "engine" | "suspension" | "tires";

export type Upgrades = Record<UpgradeKey, number>;

export const EMPTY_UPGRADES: Upgrades = { engine: 0, suspension: 0, tires: 0 };

export const MAX_UPGRADE_LEVEL = 8;

export interface UpgradeDef {
  key: UpgradeKey;
  name: string;
  tagline: string;
  blurb: string;
  baseCost: number;
  /** diminishing returns: fraction = [level/(level+halfPoint)] / [MAX/(MAX+halfPoint)],
   *  so level 8 delivers 100% of the listed bonus and early levels give more per coin */
  halfPoint: number;
  torqueBonus: number;
  speedBonus: number;
  travelBonus: number;
  dampingBonus: number;
  gripBonus: number;
}

export const UPGRADE_DEFS: Record<UpgradeKey, UpgradeDef> = {
  engine: {
    key: "engine",
    name: "Engine",
    tagline: "Torque & top speed",
    blurb:
      "Bored-out cylinders, a hotter spark. Pulls harder out of valleys and screams louder at the top end.",
    baseCost: 60,
    halfPoint: 3,
    torqueBonus: 0.8,
    speedBonus: 0.42,
    travelBonus: 0,
    dampingBonus: 0,
    gripBonus: 0,
  },
  suspension: {
    key: "suspension",
    name: "Suspension",
    tagline: "Travel & damping",
    blurb:
      "Longer coilovers and thicker oil. Soaks up brutal landings and keeps the tires planted on washboard ridges.",
    baseCost: 50,
    halfPoint: 3,
    torqueBonus: 0,
    speedBonus: 0,
    travelBonus: 0.55,
    dampingBonus: 0.85,
    gripBonus: 0,
  },
  tires: {
    key: "tires",
    name: "Tires",
    tagline: "Grip & climb",
    blurb:
      "Deep lugs and a softer compound. More bite before the wheels break loose on steep, dark climbs.",
    baseCost: 50,
    halfPoint: 3,
    torqueBonus: 0,
    speedBonus: 0,
    travelBonus: 0,
    dampingBonus: 0,
    gripBonus: 0.6,
  },
};

export const UPGRADE_KEYS: UpgradeKey[] = ["engine", "suspension", "tires"];

/** level/(level+halfPoint): fast early gains, gentle late gains. */
export function diminish(level: number, halfPoint: number): number {
  if (level <= 0) return 0;
  return level / (level + halfPoint);
}

export function upgradeCost(key: UpgradeKey, currentLevel: number): number {
  if (currentLevel >= MAX_UPGRADE_LEVEL) return Infinity;
  const def = UPGRADE_DEFS[key];
  const raw = def.baseCost * Math.pow(currentLevel + 1, 1.35);
  return Math.max(5, Math.round(raw / 5) * 5);
}

export interface DerivedStats {
  torqueMul: number;
  maxSpeedMul: number;
  travelMul: number;
  dampingMul: number;
  gripMul: number;
  /* absolute values handed to the vehicle solver */
  engineForce: number;
  maxSpeed: number;
  travel: number;
  damping: number;
  grip: number;
}

/** 0..1 fraction of an upgrade's full bonus at a given level (level 8 = 1). */
export function upgradeFraction(level: number, halfPoint: number): number {
  return diminish(clampLevel(level), halfPoint) / diminish(MAX_UPGRADE_LEVEL, halfPoint);
}

export function getDerivedStats(upgrades: Upgrades): DerivedStats {
  const e = upgradeFraction(upgrades.engine, UPGRADE_DEFS.engine.halfPoint);
  const s = upgradeFraction(upgrades.suspension, UPGRADE_DEFS.suspension.halfPoint);
  const t = upgradeFraction(upgrades.tires, UPGRADE_DEFS.tires.halfPoint);

  const torqueMul = 1 + UPGRADE_DEFS.engine.torqueBonus * e;
  const maxSpeedMul = 1 + UPGRADE_DEFS.engine.speedBonus * e;
  const travelMul = 1 + UPGRADE_DEFS.suspension.travelBonus * s;
  const dampingMul = 1 + UPGRADE_DEFS.suspension.dampingBonus * s;
  const gripMul = 1 + UPGRADE_DEFS.tires.gripBonus * t;

  return {
    torqueMul,
    maxSpeedMul,
    travelMul,
    dampingMul,
    gripMul,
    engineForce: TUNING.drive.engineForce * torqueMul,
    maxSpeed: TUNING.drive.baseMaxSpeed * maxSpeedMul,
    travel: TUNING.suspension.travel * travelMul,
    damping: TUNING.suspension.damping * dampingMul,
    grip: TUNING.drive.baseGrip * gripMul,
  };
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(level)));
}

/* ------------------------------------------------------------------ */
/*  TUNING — single source of truth for the simulation                 */
/* ------------------------------------------------------------------ */

export const TUNING = {
  /* fixed timestep & integration */
  fixedDt: 1 / 60,
  maxFrameDt: 0.1,
  maxSubSteps: 8,

  gravity: 22,
  airDrag: 0.0022,
  angularDrag: 0.28,
  /** extra spin damping in mid-air when not holding pitch input (arcade stabiliser) */
  airStabilize: 4.2,
  /** leaving the ground clamps pitch rate to this (rad/s) so crests don't launch the car into a spin */
  takeoffPitchCap: 2.6,
  maxAngularSpeed: 11.5,

  chassis: {
    mass: 190,
    inertia: 112,
    collisionRadius: 0.05,
    collisionStiffness: 130000,
    collisionDamping: 3600,
    collisionFriction: 0.65,
    collisionPoints: [
      { x: -1.22, y: -0.27 },
      { x: 1.22, y: -0.27 },
      { x: 1.27, y: 0.08 },
      { x: -1.22, y: 0.14 },
      { x: -0.56, y: 0.64 },
      { x: 0.18, y: 0.64 },
      { x: 0.45, y: 0.22 },
    ],
    headLocal: { x: -0.1, y: 0.8 },
    headRadius: 0.21,
  },

  suspension: {
    rearAnchor: { x: -1.04, y: -0.1 },
    frontAnchor: { x: 1.04, y: -0.1 },
    /** full-droop distance from anchor to wheel centre */
    restLength: 0.58,
    travel: 0.28,
    stiffness: 18500,
    damping: 1150,
    bumpStopMultiplier: 8,
    wheelRadius: 0.44,
  },

  drive: {
    engineForce: 5000,
    reverseFactor: 0.72,
    brakeFactor: 1.2,
    baseGrip: 0.98,
    rollingResistance: 0.008,
    baseMaxSpeed: 23,
    airTorque: 1700,
  },

  fuel: {
    capacity: 100,
    burnPerSecond: 2.2,
    burnPerMeter: 0.045,
    canRefill: 22,
    lowFraction: 0.25,
    beepInterval: 1.0,
    stopSpeed: 0.8,
    stopDelay: 1.0,
  },

  pickups: {
    coinValue: 10,
    coinRadius: 0.3,
    coinCollectRadius: 0.85,
    fuelRadius: 0.48,
    fuelCollectRadius: 1.05,
    coinCell: 30,
    fuelCell: 150,
    coinGroupChance: 0.86,
  },

  stunts: {
    minAirTime: 0.26,
    landingGrace: 0.22,
    coinsPerFlip: 40,
    flipForgiveness: 0.5,
    bigAirTime: 1.3,
    bigAirBonus: 15,
  },

  crash: {
    delay: 0.95,
  },

  start: {
    x: 4,
    yOffset: 0.06,
  },
} as const;
