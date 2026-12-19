import { TUNING } from "./config";
import type { Vec2 } from "./config";

/* ------------------------------------------------------------------ */
/*  Deterministic noise                                                */
/* ------------------------------------------------------------------ */

const TAU = Math.PI * 2;

export function hash01(n: number, seed: number): number {
  let h = (Math.imul(n | 0, 0x27d4eb2d) ^ (seed >>> 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function grad1(i: number, seed: number): number {
  return hash01(i, seed) * 2 - 1;
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Smooth 1-D Perlin-style gradient noise, roughly in [-1, 1]. */
export function perlin1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = grad1(i, seed);
  const b = grad1(i + 1, seed);
  const u = quintic(f);
  const v = a * f + (b * (f - 1) - a * f) * u;
  return v * 1.9;
}

/* ------------------------------------------------------------------ */
/*  Terrain height field                                               */
/* ------------------------------------------------------------------ */

const START_FLAT_UNTIL = 11;
const START_BLEND_END = 38;
const BUMPS_ENABLED = true;

const r0Cache = new Map<number, number>();

function phase(k: number, seed: number): number {
  return hash01(k * 7919 + 17, seed) * TAU;
}

function rawHeight(x: number, seed: number): number {
  const p1 = phase(1, seed);
  const p2 = phase(2, seed);
  const p3 = phase(3, seed);
  const p4 = phase(4, seed);
  const warp = x + 1.6 * Math.sin(x / 41 + phase(9, seed));

  let h = 0;
  /* layered sine swell — long climbs, crests and valleys */
  h += 3.2 * Math.sin(warp / 17.5 + p1);
  h += 1.75 * Math.sin(warp / 8.6 + p2);
  h += 0.8 * Math.sin(warp / 4.4 + p3);
  h += 0.28 * Math.sin(warp / 2.05 + p4);

  /* Perlin fbm detail — irregular, organic slopes */
  let amp = 0.95;
  let freq = 1 / 25;
  for (let o = 0; o < 4; o++) {
    h += amp * perlin1(warp * freq, seed + 101 * (o + 1));
    amp *= 0.52;
    freq *= 2.07;
  }

  /* occasional smooth kickers and dips — gaussians with a steeper landing side
     on kickers, so fast cars launch into proper air without any sharp spikes */
  if (BUMPS_ENABLED) {
    const cell = 26;
    const ci = Math.floor(x / cell);
    for (let k = ci - 1; k <= ci + 1; k++) {
      const roll = hash01(k * 13 + 5, seed + 501);
      if (roll < 0.52) {
        /* kicker: long ramp up to a lip, quicker (but smooth) drop behind it */
        const cx = (k + 0.25 + 0.5 * hash01(k * 7 + 3, seed + 502)) * cell;
        const sigmaUp = 2.4 + 0.8 * hash01(k * 11 + 7, seed + 503);
        const sigmaDown = 1.55 + 0.5 * hash01(k * 23 + 11, seed + 507);
        const amp = 1.35 + 0.9 * hash01(k * 19 + 1, seed + 505);
        const dx = x - cx;
        if (dx > -4.4 * sigmaUp && dx < 4.4 * sigmaDown) {
          const sg = dx < 0 ? sigmaUp : sigmaDown;
          const u = dx / sg;
          h += amp * Math.exp(-0.5 * u * u);
        }
      } else if (roll < 0.76) {
        /* bowl: broad, soft dip */
        const cx = (k + 0.2 + 0.6 * hash01(k * 7 + 3, seed + 502)) * cell;
        const sigma = 2.8 + 2.2 * hash01(k * 11 + 7, seed + 503);
        const u = (x - cx) / sigma;
        if (u > -3.2 && u < 3.2) {
          const amp = 0.85 + 0.95 * hash01(k * 19 + 1, seed + 505);
          h -= amp * Math.exp(-0.5 * u * u);
        }
      }
    }
  }

  return h;
}

function rawZero(seed: number): number {
  let v = r0Cache.get(seed);
  if (v === undefined) {
    v = rawHeight(0, seed);
    r0Cache.set(seed, v);
  }
  return v;
}

/** World height of the driveable surface at x (metres, y is up). */
export function terrainHeight(x: number, seed: number): number {
  const s = seed >>> 0;
  if (x <= START_FLAT_UNTIL) return 0;
  const raw = rawHeight(x, s) - rawZero(s);
  if (x >= START_BLEND_END) return raw;
  const t = (x - START_FLAT_UNTIL) / (START_BLEND_END - START_FLAT_UNTIL);
  return raw * quintic(t);
}

const SLOPE_EPS = 0.04;

export function terrainSlope(x: number, seed: number): number {
  return (
    (terrainHeight(x + SLOPE_EPS, seed) - terrainHeight(x - SLOPE_EPS, seed)) /
    (2 * SLOPE_EPS)
  );
}

/** Unit normal pointing up/away from the ground. */
export function terrainNormal(x: number, seed: number): Vec2 {
  const s = terrainSlope(x, seed);
  const inv = 1 / Math.hypot(s, 1);
  return { x: -s * inv, y: inv };
}

/** Signed distance from a point to the terrain surface (positive = above). */
export function terrainSignedDistance(
  x: number,
  y: number,
  seed: number,
): number {
  const s = terrainSlope(x, seed);
  const inv = 1 / Math.hypot(s, 1);
  return (y - terrainHeight(x, seed)) * inv;
}

/* ------------------------------------------------------------------ */
/*  Pickups — deterministic along the track                            */
/* ------------------------------------------------------------------ */

export type PickupKind = "coin" | "fuel";

export interface Pickup {
  id: string;
  kind: PickupKind;
  x: number;
  y: number;
  r: number;
  value: number;
}

const COIN_SALT = 0x51ed270b;
const FUEL_SALT = 0x0a53c9e1;

export function pickupsInRange(
  seed: number,
  xMin: number,
  xMax: number,
  collected?: Set<string>,
): Pickup[] {
  const out: Pickup[] = [];
  const s = seed >>> 0;

  /* coin arcs — groups of 5–7 floating in a gentle rainbow over the road */
  const c0 = Math.max(0, Math.floor((xMin - 12) / TUNING.pickups.coinCell) - 1);
  const c1 = Math.floor((xMax + 12) / TUNING.pickups.coinCell) + 1;
  for (let k = c0; k <= c1; k++) {
    const roll = hash01(k * 3 + 1, s ^ COIN_SALT);
    if (k !== 0 && roll > TUNING.pickups.coinGroupChance) continue;
    const base =
      k * TUNING.pickups.coinCell + 9 + hash01(k * 5 + 2, s ^ COIN_SALT) * 8;
    const count = 5 + Math.floor(hash01(k * 7 + 3, s ^ COIN_SALT) * 3);
    const spacing = 1.15;
    const lift = 0.75 + hash01(k * 11 + 4, s ^ COIN_SALT) * 1.1;
    for (let i = 0; i < count; i++) {
      const id = `c:${k}:${i}`;
      if (collected?.has(id)) continue;
      const t = count === 1 ? 0.5 : i / (count - 1);
      const x = base + i * spacing;
      const y = terrainHeight(x, s) + 1.08 + Math.sin(Math.PI * t) * lift;
      out.push({
        id,
        kind: "coin",
        x,
        y,
        r: TUNING.pickups.coinRadius,
        value: TUNING.pickups.coinValue,
      });
    }
  }

  /* fuel cans — one per 105 m cell, never at the exact same spot */
  const f0 = Math.max(0, Math.floor((xMin - 10) / TUNING.pickups.fuelCell) - 1);
  const f1 = Math.floor((xMax + 10) / TUNING.pickups.fuelCell) + 1;
  for (let k = f0; k <= f1; k++) {
    const id = `f:${k}`;
    if (collected?.has(id)) continue;
    const x =
      k * TUNING.pickups.fuelCell +
      55 +
      hash01(k * 13 + 7, s ^ FUEL_SALT) * 35;
    const y = terrainHeight(x, s) + 1.12;
    out.push({
      id,
      kind: "fuel",
      x,
      y,
      r: TUNING.pickups.fuelRadius,
      value: TUNING.fuel.canRefill,
    });
  }

  return out;
}

/** Visual chunk helper: sample the surface at a fixed spacing. */
export function sampleTerrain(
  x0: number,
  x1: number,
  step: number,
  seed: number,
): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const n = Math.max(1, Math.ceil((x1 - x0) / step));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    pts.push({ x, y: terrainHeight(x, seed) });
  }
  return pts;
}
