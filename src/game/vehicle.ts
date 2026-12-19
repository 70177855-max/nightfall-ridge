import { TUNING } from "./config";
import type { DerivedStats, Vec2 } from "./config";
import { terrainHeight, terrainNormal, terrainSignedDistance } from "./terrain";

/* ------------------------------------------------------------------ */
/*  Vehicle — rigid chassis + two raycast suspension wheels            */
/*  World units are metres / seconds / radians. y is up, +x is forward. */
/*  angle is CCW-positive, so positive angular velocity = nose-up      */
/*  (a backflip while airborne).                                       */
/* ------------------------------------------------------------------ */

export interface WheelState {
  /** compression from full droop, 0..restLength (m) */
  comp: number;
  contact: boolean;
  normalForce: number;
  /** 0..1 how much the tire is sliding */
  slip: number;
  /** visual rotation (rad) and angular velocity (rad/s) */
  spin: number;
  spinVel: number;
  /** world position of the wheel centre */
  cx: number;
  cy: number;
  /** contact normal (world) */
  nx: number;
  ny: number;
  /** tangential velocity at the contact (m/s) */
  vt: number;
}

export interface Vehicle {
  /** centre of mass (world) */
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angVel: number;
  wheels: [WheelState, WheelState];
  airborne: boolean;
  airTime: number;
  /** 0..1 normalized engine speed for audio/visuals */
  engineRpm: number;
  /** true when the driver's helmet is touching the ground */
  headHit: boolean;
  /** last step's drive slip, 0..1 (for dust + audio) */
  driveSlip: number;
}

const ANCHORS = [TUNING.suspension.rearAnchor, TUNING.suspension.frontAnchor] as const;

function makeWheel(): WheelState {
  return {
    comp: 0,
    contact: false,
    normalForce: 0,
    slip: 0,
    spin: 0,
    spinVel: 0,
    cx: 0,
    cy: 0,
    nx: 0,
    ny: 1,
    vt: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function staticCompression(): number {
  return (TUNING.chassis.mass * TUNING.gravity * 0.5) / TUNING.suspension.stiffness;
}

/** Spawn height for the centre of mass so the car rests on its springs. */
export function restingComY(groundY: number): number {
  const s = TUNING.suspension;
  const anchorY = s.rearAnchor.y;
  return (
    groundY +
    s.wheelRadius +
    (s.restLength - staticCompression()) -
    anchorY +
    TUNING.start.yOffset
  );
}

export function createVehicle(seed: number): Vehicle {
  const startX = TUNING.start.x;
  const ground = terrainHeight(startX, seed);
  const v: Vehicle = {
    x: startX,
    y: restingComY(ground),
    vx: 0,
    vy: 0,
    angle: 0,
    angVel: 0,
    wheels: [makeWheel(), makeWheel()],
    airborne: false,
    airTime: 0,
    engineRpm: 0,
    headHit: false,
    driveSlip: 0,
  };
  for (let i = 0; i < 2; i++) {
    const w = v.wheels[i];
    w.comp = staticCompression();
    w.contact = true;
    w.cx = v.x + ANCHORS[i].x;
    w.cy = v.y + ANCHORS[i].y - (TUNING.suspension.restLength - w.comp);
    w.spin = i * 1.3;
  }
  return v;
}

/** Transform a chassis-local point to world space. */
export function localToWorld(v: Vehicle, lx: number, ly: number): Vec2 {
  const c = Math.cos(v.angle);
  const s = Math.sin(v.angle);
  return { x: v.x + lx * c - ly * s, y: v.y + lx * s + ly * c };
}

/** World position of the driver's helmet centre. */
export function headWorld(v: Vehicle): Vec2 {
  const h = TUNING.chassis.headLocal;
  return localToWorld(v, h.x, h.y);
}

/**
 * March along the suspension axis from the wheel anchor and find where the
 * wheel circle first touches the terrain. Returns distance along `down`
 * (0..maxLen) or null when the wheel hangs free at full droop.
 */
function raycastSuspension(
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  maxLen: number,
  radius: number,
  seed: number,
): number | null {
  if (terrainSignedDistance(ax, ay, seed) - radius <= 0) return 0;
  const steps = 18;
  let prevD = 0;
  for (let i = 1; i <= steps; i++) {
    const d = (maxLen * i) / steps;
    const sd = terrainSignedDistance(ax + dx * d, ay + dy * d, seed) - radius;
    if (sd <= 0) {
      let lo = prevD;
      let hi = d;
      for (let j = 0; j < 9; j++) {
        const mid = 0.5 * (lo + hi);
        const sm = terrainSignedDistance(ax + dx * mid, ay + dy * mid, seed) - radius;
        if (sm <= 0) hi = mid;
        else lo = mid;
      }
      return 0.5 * (lo + hi);
    }
    prevD = d;
  }
  return null;
}

export interface StepInput {
  gas: number;
  brake: number;
  engineOn: boolean;
}

/**
 * Advance the vehicle by one fixed step. Returns true when the driver's head
 * is touching the terrain (the caller decides what a crash means).
 */
export function stepVehicle(
  v: Vehicle,
  input: StepInput,
  stats: DerivedStats,
  seed: number,
  dt: number,
): boolean {
  const gas = clamp(input.gas, 0, 1);
  const brake = clamp(input.brake, 0, 1);
  const engineOn = input.engineOn;

  const sus = TUNING.suspension;
  const drv = TUNING.drive;
  const ch = TUNING.chassis;
  const m = ch.mass;
  const I = ch.inertia;

  const c = Math.cos(v.angle);
  const s = Math.sin(v.angle);
  /* chassis-down and chassis-forward in world space */
  const downX = s;
  const downY = -c;
  const fwdX = c;
  const fwdY = s;

  let fx = 0;
  let fy = 0;
  let torque = 0;

  /* gravity */
  fy -= m * TUNING.gravity;

  /* quadratic air drag */
  const speed = Math.hypot(v.vx, v.vy);
  fx -= TUNING.airDrag * v.vx * speed * m;
  fy -= TUNING.airDrag * v.vy * speed * m;

  const vFwd = v.vx * fwdX + v.vy * fwdY;

  let anyContact = false;
  let slipMax = 0;

  /* ---- pass 1: raycast both wheels, compute spring/damper normal forces ---- */
  interface ContactSlot {
    hit: boolean;
    wx: number;
    wy: number;
    nx: number;
    ny: number;
    tx: number;
    ty: number;
    rx: number;
    ry: number;
    vt: number;
    N: number;
    comp: number;
  }
  const slots: ContactSlot[] = [];
  let totalN = 0;

  for (let i = 0; i < 2; i++) {
    const a = ANCHORS[i];
    const w = v.wheels[i];
    const ax = v.x + a.x * c - a.y * s;
    const ay = v.y + a.x * s + a.y * c;
    const hit = raycastSuspension(ax, ay, downX, downY, sus.restLength, sus.wheelRadius, seed);

    if (hit === null) {
      w.contact = false;
      w.comp = 0;
      w.normalForce = 0;
      w.slip = 0;
      w.cx = ax + downX * sus.restLength;
      w.cy = ay + downY * sus.restLength;
      w.nx = 0;
      w.ny = 1;
      w.vt = 0;
      slots.push({ hit: false, wx: 0, wy: 0, nx: 0, ny: 1, tx: 1, ty: 0, rx: 0, ry: 0, vt: 0, N: 0, comp: 0 });
      continue;
    }

    anyContact = true;
    const comp = Math.max(0, sus.restLength - hit);
    const wx = ax + downX * hit;
    const wy = ay + downY * hit;
    const n = terrainNormal(wx, seed);
    const tx = n.y;
    const ty = -n.x;

    /* rigid-body velocity at the wheel centre */
    const rx = wx - v.x;
    const ry = wy - v.y;
    const vwx = v.vx - v.angVel * ry;
    const vwy = v.vy + v.angVel * rx;
    const vn = vwx * n.x + vwy * n.y;
    const vt = vwx * tx + vwy * ty;

    /* spring + damper + bump stop, pushing along the terrain normal */
    let N = sus.stiffness * comp - stats.damping * vn;
    if (comp > stats.travel) {
      N += sus.stiffness * sus.bumpStopMultiplier * (comp - stats.travel);
    }
    if (N < 0) N = 0;
    totalN += N;

    fx += n.x * N;
    fy += n.y * N;
    torque += rx * (n.y * N) - ry * (n.x * N);

    slots.push({ hit: true, wx, wy, nx: n.x, ny: n.y, tx, ty, rx, ry, vt, N, comp });
  }

  /* ---- pass 2: longitudinal tire forces. Drive torque is split by normal
     load (like a centre diff), so the planted rear wheel does the work and
     an unloaded front wheel doesn't spin itself into the ground. ---- */
  const fwdRatio = Math.max(0, vFwd) / stats.maxSpeed;
  const revRatio = Math.max(0, -vFwd) / (stats.maxSpeed * 0.55);
  const driveFalloff = Math.max(0, 1 - fwdRatio * fwdRatio);
  const reverseFalloff = Math.max(0, 1 - revRatio * revRatio);
  /* rolling drag; a dead engine adds compression braking so a stranded car
     actually coasts to a stop instead of rolling forever */
  const rollK = engineOn ? drv.rollingResistance : drv.rollingResistance * 6;

  for (let i = 0; i < 2; i++) {
    const w = v.wheels[i];
    const sl = slots[i];
    if (!sl.hit) continue;

    const share = totalN > 1 ? sl.N / totalN : 0.5;
    let req = 0;
    if (gas > 0.001 && engineOn) {
      /* torque falls away toward top speed */
      req += stats.engineForce * share * gas * driveFalloff;
    } else if (brake > 0.001) {
      /* mechanical brakes work even when the engine is dead; reverse needs fuel */
      if (sl.vt > 0.7) {
        req -= stats.engineForce * 0.5 * drv.brakeFactor * brake;
      } else if (engineOn) {
        req -= stats.engineForce * share * drv.reverseFactor * brake * reverseFalloff;
      }
    }

    const roll = -sl.vt * rollK * sl.N;
    const maxF = stats.grip * sl.N;
    let force = req + roll;
    let slip = 0;
    if (force > maxF) {
      if (req > maxF) slip = clamp((req - maxF) / (maxF * 0.5 + 1), 0, 1);
      force = maxF;
    } else if (force < -maxF) {
      if (req < -maxF) slip = clamp((-req - maxF) / (maxF * 0.5 + 1), 0, 1);
      force = -maxF;
    }
    slipMax = Math.max(slipMax, slip);

    fx += sl.tx * force;
    fy += sl.ty * force;
    torque += sl.rx * (sl.ty * force) - sl.ry * (sl.tx * force);

    w.contact = true;
    w.comp = sl.comp;
    w.normalForce = sl.N;
    w.slip = slip;
    w.cx = sl.wx;
    w.cy = sl.wy;
    w.nx = sl.nx;
    w.ny = sl.ny;
    w.vt = sl.vt;
  }

  /* ---- chassis collision sample points (roll cage, bumpers, underbody) ---- */
  const cr = ch.collisionRadius;
  for (let i = 0; i < ch.collisionPoints.length; i++) {
    const p = ch.collisionPoints[i];
    const px = v.x + p.x * c - p.y * s;
    const py = v.y + p.x * s + p.y * c;
    const sd = terrainSignedDistance(px, py, seed);
    if (sd >= cr) continue;
    const n = terrainNormal(px, seed);
    const rx = px - v.x;
    const ry = py - v.y;
    const vpx = v.vx - v.angVel * ry;
    const vpy = v.vy + v.angVel * rx;
    const vn = vpx * n.x + vpy * n.y;
    const pen = cr - sd;
    let Fn = ch.collisionStiffness * pen - ch.collisionDamping * vn;
    if (Fn <= 0) continue;
    /* cap absurd forces from deep penetration so the solver stays calm */
    if (Fn > 60000) Fn = 60000;
    fx += n.x * Fn;
    fy += n.y * Fn;
    torque += rx * (n.y * Fn) - ry * (n.x * Fn);

    const tx = n.y;
    const ty = -n.x;
    const vt = vpx * tx + vpy * ty;
    const Ft = -clamp(vt / 0.6, -1, 1) * ch.collisionFriction * Fn;
    fx += tx * Ft;
    fy += ty * Ft;
    torque += rx * (ty * Ft) - ry * (tx * Ft);
  }

  /* ---- mid-air pitch control: gas = backflip (+), brake = frontflip (-) ---- */
  const airborne = !anyContact;
  const torqueInput = gas - brake;
  if (airborne && engineOn && Math.abs(torqueInput) > 0.001) {
    const lim = TUNING.maxAngularSpeed * 0.9;
    const sameDir = Math.sign(torqueInput) === Math.sign(v.angVel);
    if (!sameDir || Math.abs(v.angVel) < lim) {
      torque += torqueInput * drv.airTorque;
    }
  }

  /* ---- integrate ---- */
  v.vx += (fx / m) * dt;
  v.vy += (fy / m) * dt;
  v.angVel += (torque / I) * dt;
  /* arcade stabiliser: rotation bleeds off quickly when the player lets go
     (or counters), so flips stay controllable instead of tumbling forever */
  let angDamp = TUNING.angularDrag;
  if (airborne) {
    if (Math.abs(torqueInput) < 0.001) angDamp += TUNING.airStabilize;
    else if (torqueInput * v.angVel < 0) angDamp += TUNING.airStabilize * 0.35;
  }
  v.angVel *= Math.exp(-angDamp * dt);
  v.angVel = clamp(v.angVel, -TUNING.maxAngularSpeed, TUNING.maxAngularSpeed);

  /* leaving the ground: soften any violent pitch kick from a crest or spring
     unloading, so every jump starts from a readable attitude */
  if (airborne && !v.airborne) {
    v.angVel = clamp(v.angVel, -TUNING.takeoffPitchCap, TUNING.takeoffPitchCap);
  }

  v.x += v.vx * dt;
  v.y += v.vy * dt;
  v.angle += v.angVel * dt;
  if (v.angle > Math.PI * 4) v.angle -= Math.PI * 2;
  else if (v.angle < -Math.PI * 4) v.angle += Math.PI * 2;

  /* ---- wheel spin (visual + audio) ---- */
  const R = sus.wheelRadius;
  const spinTargets = [0, 0];
  for (let i = 0; i < 2; i++) {
    const w = v.wheels[i];
    if (w.contact) {
      let target = w.vt / R;
      if (engineOn && gas > 0.05 && w.slip > 0.02) {
        target += (Math.sign(w.vt) || 1) * (6 + 26 * w.slip) * gas;
      }
      spinTargets[i] = target;
      w.spinVel += (target - w.spinVel) * Math.min(1, dt * 18);
    } else if (engineOn && gas > 0.05) {
      spinTargets[i] = (stats.maxSpeed / R) * 0.9 * gas;
      w.spinVel += (spinTargets[i] - w.spinVel) * Math.min(1, dt * 4.5);
    } else if (engineOn && brake > 0.05) {
      spinTargets[i] = -(stats.maxSpeed * 0.55) / R * brake;
      w.spinVel += (spinTargets[i] - w.spinVel) * Math.min(1, dt * 4.5);
    } else {
      w.spinVel *= Math.exp(-0.9 * dt);
    }
    w.spin += w.spinVel * dt;
    /* keep spin bounded so it never loses float precision */
    if (w.spin > Math.PI * 200) w.spin -= Math.PI * 200;
    else if (w.spin < -Math.PI * 200) w.spin += Math.PI * 200;
  }

  v.airborne = airborne;
  v.airTime = airborne ? v.airTime + dt : 0;
  v.driveSlip = slipMax;

  /* engine note follows wheel speed; free-revving in the air */
  let rpmTarget: number;
  if (!engineOn) {
    rpmTarget = 0;
  } else if (airborne) {
    rpmTarget = gas > 0.05 ? 0.92 : brake > 0.05 ? 0.42 : 0.22;
  } else {
    const wAvg = (Math.abs(v.wheels[0].spinVel) + Math.abs(v.wheels[1].spinVel)) * 0.5 * R;
    const norm = clamp(wAvg / stats.maxSpeed, 0, 1);
    rpmTarget = clamp(0.16 + 0.84 * norm, 0, 1);
    if (gas > 0.05) rpmTarget = Math.max(rpmTarget, 0.32);
  }
  v.engineRpm += (rpmTarget - v.engineRpm) * Math.min(1, dt * 7);

  /* ---- driver head hitbox ---- */
  const h = ch.headLocal;
  const hx = v.x + h.x * c - h.y * s;
  const hy = v.y + h.x * s + h.y * c;
  v.headHit = terrainSignedDistance(hx, hy, seed) <= ch.headRadius;

  return v.headHit;
}
