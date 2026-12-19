import { TUNING } from "./config";
import { hash01, pickupsInRange, terrainHeight } from "./terrain";
import type { Simulation } from "./simulation";
import type { Vehicle } from "./vehicle";

/* ------------------------------------------------------------------ */
/*  Nightfall Ridge — Canvas 2D renderer                                */
/*  World units are metres (y up). The camera projects into CSS pixels. */
/* ------------------------------------------------------------------ */

const TAU = Math.PI * 2;
const ANCHORS = [TUNING.suspension.rearAnchor, TUNING.suspension.frontAnchor] as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothK(dt: number, rate: number): number {
  return 1 - Math.exp(-dt * rate);
}

type ParticleKind = "dust" | "smoke" | "gold" | "teal" | "ember" | "spark";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind: ParticleKind;
  rot: number;
  vr: number;
  grav: number;
  drag: number;
}

interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  size: number;
  vy: number;
}

interface Star {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  depth: number;
  warm: boolean;
}

export class Renderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  W = 1;
  H = 1;

  private stars: Star[] = [];

  /* camera */
  private camX = 6;
  private camY = 2.6;
  private zoomMul = 1;
  private anchorX = 0.5;
  private anchorY = 0.56;
  private shake = 0;
  private shakeX = 0;
  private shakeY = 0;
  private baseZoom = 50;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private dustAcc = 0;
  private smokeAcc = 0;
  private menuT = 0;
  private hasCam = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;

    /* deterministic star field */
    for (let i = 0; i < 190; i++) {
      const x = hash01(i * 3 + 1, 911);
      const y = Math.pow(hash01(i * 5 + 2, 913), 1.5) * 0.86;
      this.stars.push({
        x,
        y,
        r: 0.5 + Math.pow(hash01(i * 7 + 3, 917), 3) * 1.9,
        phase: hash01(i * 11 + 4, 919) * TAU,
        speed: 0.5 + hash01(i * 13 + 5, 923) * 1.8,
        depth: 0.4 + hash01(i * 17 + 6, 929) * 2.6,
        warm: hash01(i * 19 + 7, 931) > 0.72,
      });
    }

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const W = Math.max(320, rect.width || window.innerWidth);
    const H = Math.max(240, rect.height || window.innerHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    const metersWide = W < 560 ? 15 : W < 900 ? 21 : W < 1300 ? 23.5 : 25;
    this.baseZoom = Math.min(W / metersWide, H / 12.2);
  }

  /* ---------------------------------------------------------------- */
  /*  Camera & effects API                                             */
  /* ---------------------------------------------------------------- */

  resetCamera(sim: Simulation): void {
    const v = sim.vehicle;
    this.camX = v.x + 2.6;
    this.camY = v.y + 1.7;
    this.zoomMul = 1;
    this.shake = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.hasCam = true;
    this.particles = [];
    this.floaters = [];
    this.dustAcc = 0;
    this.smokeAcc = 0;
  }

  addShake(px: number): void {
    this.shake = Math.min(26, Math.max(this.shake, px));
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length > 420) this.particles.shift();
    this.particles.push(p);
  }

  private burst(
    x: number,
    y: number,
    count: number,
    kind: ParticleKind,
    speed: number,
    opts: Partial<Pick<Particle, "size" | "life" | "grav" | "drag" | "vy">> = {},
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const sp = speed * (0.35 + Math.random() * 0.8);
      const life = (opts.life ?? 0.6) * (0.65 + Math.random() * 0.7);
      this.pushParticle({
        x: x + (Math.random() - 0.5) * 0.2,
        y: y + (Math.random() - 0.5) * 0.2,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp + (opts.vy ?? 1.2),
        life,
        maxLife: life,
        size: (opts.size ?? 0.1) * (0.6 + Math.random() * 0.9),
        kind,
        rot: Math.random() * TAU,
        vr: (Math.random() - 0.5) * 10,
        grav: opts.grav ?? 9,
        drag: opts.drag ?? 1.4,
      });
    }
  }

  emitCoin(x: number, y: number, value: number): void {
    this.burst(x, y, 9, "gold", 3.4, { size: 0.075, life: 0.55, grav: 5 });
    this.floaters.push({
      x,
      y: y + 0.45,
      text: `+${value}`,
      color: "#ffe08a",
      life: 0.85,
      maxLife: 0.85,
      size: 0.62,
      vy: 1.9,
    });
  }

  emitFuel(x: number, y: number, amount: number, resumed: boolean): void {
    this.burst(x, y, 14, "teal", 3.6, { size: 0.085, life: 0.7, grav: 3 });
    this.burst(x, y, 6, "gold", 2.6, { size: 0.07, life: 0.6, grav: 3 });
    this.floaters.push({
      x,
      y: y + 0.7,
      text: resumed ? `REFUELED +${amount}` : `+${amount} FUEL`,
      color: "#7ff3e4",
      life: 1.25,
      maxLife: 1.25,
      size: 0.68,
      vy: 1.5,
    });
  }

  emitLand(x: number, y: number, impact: number): void {
    if (impact < 2) return;
    const n = Math.round(clamp(impact * 0.7, 2, 16));
    this.addShake(clamp(impact * 0.6, 0, 17));
    for (let i = 0; i < n; i++) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      const life = 0.5 + Math.random() * 0.55;
      this.pushParticle({
        x: x + dir * (0.5 + Math.random() * 0.9),
        y: y + 0.1,
        vx: dir * (1.4 + Math.random() * 3.6),
        vy: 0.6 + Math.random() * 2.2,
        life,
        maxLife: life,
        size: 0.2 + Math.random() * 0.32,
        kind: "dust",
        rot: 0,
        vr: 0,
        grav: 1.6,
        drag: 2.2,
      });
    }
  }

  emitCrash(x: number, y: number): void {
    this.addShake(22);
    this.burst(x, y, 22, "ember", 6.5, { size: 0.075, life: 0.9, grav: 14 });
    this.burst(x, y, 10, "smoke", 2.4, { size: 0.34, life: 1.1, grav: -0.8, vy: 1.4 });
    this.floaters.push({
      x,
      y: y + 0.9,
      text: "WIPEOUT",
      color: "#ff9a6b",
      life: 1.5,
      maxLife: 1.5,
      size: 0.95,
      vy: 1.1,
    });
  }

  emitStunt(x: number, y: number, label: string, coins: number): void {
    this.burst(x, y, 20, "gold", 5.2, { size: 0.085, life: 0.85, grav: 6 });
    this.floaters.push({
      x,
      y: y + 0.5,
      text: label,
      color: "#ffe7a6",
      life: 1.5,
      maxLife: 1.5,
      size: 0.88,
      vy: 1.35,
    });
    this.floaters.push({
      x,
      y: y - 0.15,
      text: `+${coins} COINS`,
      color: "#ffc24d",
      life: 1.5,
      maxLife: 1.5,
      size: 0.6,
      vy: 1.2,
    });
  }

  emitOutOfFuel(x: number, y: number): void {
    this.floaters.push({
      x,
      y: y + 1.4,
      text: "OUT OF FUEL",
      color: "#ff7d6b",
      life: 1.8,
      maxLife: 1.8,
      size: 0.82,
      vy: 0.7,
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Main render                                                      */
  /* ---------------------------------------------------------------- */

  render(sim: Simulation, dt: number, time: number, mode: "menu" | "game"): void {
    const ctx = this.ctx;
    const W = this.W;
    const H = this.H;
    const v = sim.vehicle;
    const seed = sim.seed;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowBlur = 0;

    /* opaque canvas buffers persist between frames — always start from a clean slate */
    ctx.fillStyle = "#03050e";
    ctx.fillRect(0, 0, W, H);


    /* ---------------- camera ---------------- */
    /* keep the showcase buggy clear of the menu copy on every layout */
    const targetAnchor =
      mode === "menu" ? (W >= 1000 ? 0.63 : W >= 640 ? (H < 560 ? 0.82 : 0.72) : 0.5) : 0.5;
    this.anchorX += (targetAnchor - this.anchorX) * smoothK(dt || 0.016, 3.2);
    this.anchorY = 0.56;

    const groundY = terrainHeight(v.x, seed);
    const speed = Math.hypot(v.vx, v.vy);
    const alt = Math.max(0, v.y - groundY - 1.6);

    if (!this.hasCam) this.resetCamera(sim);

    if (mode === "menu") {
      this.menuT += dt;
      /* on narrow portrait screens the menu copy fills the lower half, so the
         showcase buggy is framed in the open sky above it */
      const narrow = W < 640;
      const tx = v.x + (narrow ? 2.2 : 4.6) + Math.sin(this.menuT * 0.17) * (narrow ? 0.8 : 1.4);
      const ty = v.y + (narrow ? -7.8 : 1.65) + Math.sin(this.menuT * 0.11) * 0.18;
      const k = smoothK(dt || 0.016, narrow ? 2.6 : 1.6);
      this.camX += (tx - this.camX) * k;
      this.camY += (ty - this.camY) * k;
      this.zoomMul += (1.06 - this.zoomMul) * smoothK(dt || 0.016, 2);
    } else {
      const look = clamp(v.vx * 0.42 + (v.airborne ? v.vx * 0.14 : 0), -4.2, 7.2);
      const tx = v.x + look;
      const ty = v.y + 1.25 + clamp(v.vy * 0.055, -0.9, 1.5);
      const kx = smoothK(dt, 3.6);
      const ky = smoothK(dt, 2.7);
      this.camX += (tx - this.camX) * kx;
      this.camY += (ty - this.camY) * ky;
      const speedF = clamp(speed / 30, 0, 1);
      const airF = v.airborne ? clamp(alt / 9, 0, 1) : 0;
      const targetZoom = 1 - 0.13 * speedF * speedF - 0.1 * airF;
      this.zoomMul += (targetZoom - this.zoomMul) * smoothK(dt, 2.2);
    }

    const zoom = this.baseZoom * this.zoomMul;
    this.shake *= Math.exp(-(dt || 0.016) * 6.5);
    if (this.shake < 0.05) this.shake = 0;
    this.shakeX = (Math.random() * 2 - 1) * this.shake;
    this.shakeY = (Math.random() * 2 - 1) * this.shake;

    const ax = this.anchorX * W;
    const ay = this.anchorY * H;
    const camX = this.camX;
    const camY = this.camY;
    const sx = (wx: number): number => ax + (wx - camX) * zoom + this.shakeX;
    const sy = (wy: number): number => ay - (wy - camY) * zoom + this.shakeY;

    /* ---------------- sky ---------------- */
    /* the painted horizon stays in a comfortable band of the screen no matter
       how deep a valley the camera dips into; the ridges hang from it and the
       playfield terrain slides up and down in front of them */
    const horizonY = clamp(sy(0), H * 0.42, H * 0.6);
    this.drawSky(ctx, W, H, time, horizonY, camX);

    /* ---------------- parallax ridges & pines ---------------- */
    this.drawRidges(ctx, W, horizonY, zoom, camX, seed);

    /* ---------------- terrain ---------------- */
    const left = camX - ax / zoom - 2;
    const right = camX + (W - ax) / zoom + 2;
    const stepPx = 6;
    const pts: { x: number; y: number }[] = [];
    for (let px = -12; px <= W + 12; px += stepPx) {
      const wx = camX + (px - ax - this.shakeX) / zoom;
      pts.push({ x: px, y: sy(terrainHeight(wx, seed)) });
    }

    const terrainPath = new Path2D();
    terrainPath.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) terrainPath.lineTo(pts[i].x, pts[i].y);

    /* soil body */
    ctx.save();
    const soil = ctx.createLinearGradient(0, Math.min(H * 0.4, pts[0].y - 40), 0, H);
    soil.addColorStop(0, "#1b1626");
    soil.addColorStop(0.3, "#100e1a");
    soil.addColorStop(1, "#04050a");
    const fillPath = new Path2D(terrainPath);
    fillPath.lineTo(W + 20, H + 20);
    fillPath.lineTo(-20, H + 20);
    fillPath.closePath();
    ctx.fillStyle = soil;
    ctx.fill(fillPath);

    /* warm rim underglow just below the surface */
    ctx.save();
    ctx.clip(fillPath);
    const rimGrad = ctx.createLinearGradient(0, pts[0].y - 10, 0, H * 0.9);
    rimGrad.addColorStop(0, "rgba(255,140,60,0.16)");
    rimGrad.addColorStop(0.35, "rgba(255,120,50,0.04)");
    rimGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, W, H);

    /* rock / strata flecks embedded in the soil */
    const c0 = Math.floor(left / 3.1);
    const c1 = Math.floor(right / 3.1);
    for (let k = c0; k <= c1; k++) {
      const h1 = hash01(k * 7 + 1, seed ^ 0x1a2b3c);
      const h2 = hash01(k * 11 + 3, seed ^ 0x4d5e6f);
      if (h1 > 0.72) continue;
      const wx = k * 3.1 + h2 * 2.4;
      const depth = 0.35 + hash01(k * 13 + 5, seed ^ 0x77aa11) * 2.3;
      const wy = terrainHeight(wx, seed) - depth;
      const fx = sx(wx);
      const fy = sy(wy);
      if (fx < -30 || fx > W + 30) continue;
      const w = (0.25 + h1 * 0.8) * zoom;
      const h = (0.1 + h2 * 0.16) * zoom;
      ctx.fillStyle = h2 > 0.5 ? "rgba(255,170,110,0.055)" : "rgba(190,200,255,0.045)";
      ctx.beginPath();
      ctx.ellipse(fx, fy, w, h, h1 * 3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    /* tufts and stones sitting on the surface */
    for (let k = Math.floor(left / 2.3); k <= Math.ceil(right / 2.3); k++) {
      const h1 = hash01(k * 5 + 2, seed ^ 0x51a7);
      if (h1 > 0.52) continue;
      const wx = k * 2.3 + hash01(k * 3 + 1, seed ^ 0x51a7) * 1.8;
      if (wx < 1) continue;
      const gy = terrainHeight(wx, seed);
      const bx = sx(wx);
      const by = sy(gy);
      if (bx < -20 || bx > W + 20) continue;
      const h2 = hash01(k * 9 + 4, seed ^ 0x51a7);
      if (h2 < 0.66) {
        /* grass tuft */
        const hgt = (0.3 + h2 * 0.5) * zoom;
        ctx.strokeStyle = "rgba(86,80,58,0.9)";
        ctx.lineWidth = Math.max(1, zoom * 0.035);
        ctx.lineCap = "round";
        for (let j = -1; j <= 1; j++) {
          ctx.beginPath();
          ctx.moveTo(bx + j * 2, by + 1);
          ctx.quadraticCurveTo(
            bx + j * hgt * 0.35,
            by - hgt * 0.55,
            bx + j * hgt * 0.62 + (j === 0 ? hgt * 0.1 : 0),
            by - hgt,
          );
          ctx.stroke();
        }
      } else {
        /* small rock */
        const rw = (0.18 + h2 * 0.3) * zoom;
        ctx.fillStyle = "#2a2536";
        ctx.beginPath();
        ctx.ellipse(bx, by - rw * 0.25, rw, rw * 0.6, 0, Math.PI, TAU);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,170,100,0.22)";
        ctx.lineWidth = Math.max(1, zoom * 0.03);
        ctx.stroke();
      }
    }
    ctx.restore();

    /* glowing amber contour — stacked translucent strokes fake a soft glow
       far more cheaply than shadowBlur over a full-width path every frame */
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const glowLayers: readonly [number, string][] = [
      [0.92, "rgba(255,128,42,0.035)"],
      [0.56, "rgba(255,130,44,0.06)"],
      [0.32, "rgba(255,134,48,0.1)"],
      [0.17, "rgba(255,142,56,0.17)"],
      [0.1, "rgba(255,150,62,0.3)"],
    ];
    for (const [w, color] of glowLayers) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(3, zoom * w);
      ctx.stroke(terrainPath);
    }
    ctx.strokeStyle = "#ff9f3f";
    ctx.lineWidth = Math.max(3, zoom * 0.075);
    ctx.stroke(terrainPath);
    ctx.strokeStyle = "#ffe4ae";
    ctx.lineWidth = Math.max(1.2, zoom * 0.026);
    ctx.stroke(terrainPath);
    ctx.restore();

    /* ---------------- pickups ---------------- */
    this.drawPickups(ctx, sim, left, right, time, zoom, sx, sy);

    /* ---------------- car shadow ---------------- */
    {
      const shadowX = sx(v.x);
      const shadowY = sy(terrainHeight(v.x, seed));
      const drop = Math.max(0, v.y - groundY);
      const a = clamp(1 - (drop - 1) / 7, 0, 1) * 0.42;
      if (a > 0.01) {
        ctx.save();
        ctx.fillStyle = `rgba(0,0,0,${a})`;
        ctx.beginPath();
        ctx.ellipse(shadowX, shadowY + 3, zoom * 1.35 * (1 + drop * 0.03), zoom * 0.17, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }

    /* ---------------- vehicle ---------------- */
    this.drawVehicle(ctx, v, time, zoom, sx, sy, mode === "game");

    /* ---------------- particles & floaters ---------------- */
    this.updateAndDrawParticles(ctx, sim, dt, mode, zoom, sx, sy, time);
    this.drawFloaters(ctx, dt, zoom, sx, sy);

    /* ---------------- atmosphere ---------------- */
    const vig = ctx.createRadialGradient(W * 0.5, H * 0.52, Math.min(W, H) * 0.32, W * 0.5, H * 0.52, Math.max(W, H) * 0.78);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(2,3,10,0.62)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }

  /* ---------------------------------------------------------------- */
  /*  Sky, moon, stars, ridges                                         */
  /* ---------------------------------------------------------------- */

  private drawSky(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    time: number,
    horizonY: number,
    camX: number,
  ): void {
    const hy = horizonY;
    const sky = ctx.createLinearGradient(0, 0, 0, hy + 10);
    sky.addColorStop(0, "#03050e");
    sky.addColorStop(0.38, "#080d20");
    sky.addColorStop(0.68, "#141633");
    sky.addColorStop(0.86, "#2a2040");
    sky.addColorStop(1, "#4b2c42");
    ctx.fillStyle = sky;
    /* fill the whole viewport: below the horizon the dusk colour carries down
       behind the ridges instead of leaving a flat black band */
    ctx.fillRect(0, 0, W, H);

    /* faint milky band */
    const band = ctx.createLinearGradient(W * 0.15, 0, W * 0.85, hy);
    band.addColorStop(0, "rgba(90,110,190,0)");
    band.addColorStop(0.5, "rgba(110,120,200,0.07)");
    band.addColorStop(1, "rgba(90,110,190,0)");
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, W, hy);

    /* stars */
    for (const st of this.stars) {
      const px = (((st.x * W * 1.15 - camX * st.depth * 2.2) % (W * 1.15)) + W * 1.15) % (W * 1.15) - W * 0.075;
      const py = st.y * hy * 0.95;
      const tw = 0.55 + 0.45 * Math.sin(time * st.speed + st.phase);
      const alpha = tw * (0.35 + 0.65 * (1 - st.y));
      if (alpha < 0.04) continue;
      ctx.fillStyle = st.warm
        ? `rgba(255,224,186,${alpha.toFixed(3)})`
        : `rgba(206,222,255,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, st.r, 0, TAU);
      ctx.fill();
      if (st.r > 1.7) {
        ctx.strokeStyle = `rgba(210,225,255,${(alpha * 0.35).toFixed(3)})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(px - st.r * 3, py);
        ctx.lineTo(px + st.r * 3, py);
        ctx.moveTo(px, py - st.r * 3);
        ctx.lineTo(px, py + st.r * 3);
        ctx.stroke();
      }
    }

    /* occasional shooting star */
    {
      const cyc = time % 11;
      if (cyc < 0.75) {
        const t = cyc / 0.75;
        const x0 = W * 0.16 + t * W * 0.3;
        const y0 = H * 0.1 + t * H * 0.16;
        const g = ctx.createLinearGradient(x0 - 110, y0 - 62, x0, y0);
        g.addColorStop(0, "rgba(255,255,255,0)");
        g.addColorStop(1, `rgba(255,246,224,${(Math.sin(t * Math.PI) * 0.85).toFixed(3)})`);
        ctx.strokeStyle = g;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x0 - 110, y0 - 62);
        ctx.lineTo(x0, y0);
        ctx.stroke();
      }
    }

    /* moon with layered glow */
    const R = clamp(W * 0.058, 42, 88);
    const mx = W * 0.775 - (camX - 4) * 0.22;
    const my = clamp(hy * 0.24, H * 0.14, H * 0.3);
    const halo = ctx.createRadialGradient(mx, my, R * 0.6, mx, my, R * 5.4);
    halo.addColorStop(0, "rgba(255,236,200,0.26)");
    halo.addColorStop(0.28, "rgba(220,200,190,0.1)");
    halo.addColorStop(1, "rgba(120,130,200,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(mx - R * 5.6, my - R * 5.6, R * 11.2, R * 11.2);

    const disc = ctx.createRadialGradient(mx - R * 0.32, my - R * 0.34, R * 0.1, mx, my, R);
    disc.addColorStop(0, "#fffaf0");
    disc.addColorStop(0.55, "#f1e7d2");
    disc.addColorStop(1, "#c8bca6");
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(mx, my, R, 0, TAU);
    ctx.fill();

    /* craters */
    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, R, 0, TAU);
    ctx.clip();
    const craters: [number, number, number][] = [
      [-0.3, -0.22, 0.2],
      [0.22, 0.1, 0.26],
      [-0.1, 0.38, 0.14],
      [0.4, -0.36, 0.12],
      [-0.46, 0.2, 0.1],
      [0.05, -0.08, 0.09],
      [0.16, 0.52, 0.08],
    ];
    for (const [cx, cy, cr] of craters) {
      const px = mx + cx * R;
      const py = my + cy * R;
      const g = ctx.createRadialGradient(px - cr * R * 0.2, py - cr * R * 0.2, cr * R * 0.1, px, py, cr * R);
      g.addColorStop(0, "rgba(112,98,88,0.2)");
      g.addColorStop(0.7, "rgba(126,112,98,0.11)");
      g.addColorStop(1, "rgba(140,124,108,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, cr * R, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "rgba(255,250,235,0.1)";
      ctx.beginPath();
      ctx.arc(px - cr * R * 0.16, py - cr * R * 0.18, cr * R * 0.58, 0, TAU);
      ctx.fill();
    }
    /* soft shadow on the lower limb */
    const limb = ctx.createLinearGradient(mx, my - R, mx, my + R);
    limb.addColorStop(0.55, "rgba(60,50,70,0)");
    limb.addColorStop(1, "rgba(40,34,58,0.28)");
    ctx.fillStyle = limb;
    ctx.fillRect(mx - R, my - R, R * 2, R * 2);
    ctx.restore();

    /* horizon haze — fades in above the horizon and melts away below it */
    const hazeTop = hy - H * 0.2;
    const haze = ctx.createLinearGradient(0, hazeTop, 0, hy + H * 0.3);
    haze.addColorStop(0, "rgba(190,110,110,0)");
    haze.addColorStop(0.4, "rgba(214,130,110,0.22)");
    haze.addColorStop(1, "rgba(130,95,150,0)");
    ctx.fillStyle = haze;
    ctx.fillRect(0, hazeTop, W, H * 0.5 + 10);
  }

  private ridgeShape(wx: number, layer: number, seed: number): number {
    const p = layer * 1.7 + (seed % 97) * 0.13;
    if (layer === 0) {
      /* far jagged range */
      const a = Math.abs(Math.sin(wx * 0.62 + p));
      const b = Math.abs(Math.sin(wx * 1.45 + p * 2.3));
      const c = Math.sin(wx * 3.3 + p * 3.1);
      return 0.3 + 0.46 * Math.pow(1 - a, 1.5) + 0.2 * Math.pow(1 - b, 1.7) + 0.05 * c;
    }
    if (layer === 1) {
      const a = 0.5 + 0.5 * Math.sin(wx * 0.85 + p);
      const b = 0.5 + 0.5 * Math.sin(wx * 2.05 + p * 2.1);
      const c = 0.5 + 0.5 * Math.sin(wx * 4.6 + p * 0.7);
      return 0.24 + 0.42 * a + 0.24 * b + 0.1 * c;
    }
    const a = 0.5 + 0.5 * Math.sin(wx * 1.2 + p);
    const b = 0.5 + 0.5 * Math.sin(wx * 2.9 + p * 1.9);
    const c = 0.5 + 0.5 * Math.sin(wx * 6.4 + p * 0.5);
    return 0.2 + 0.4 * a + 0.26 * b + 0.14 * c;
  }

  private drawRidges(
    ctx: CanvasRenderingContext2D,
    W: number,
    horizonY: number,
    zoom: number,
    camX: number,
    seed: number,
  ): void {
    const u = zoom / 57.6;
    /* hang the ridge line off the painted horizon so the tallest crests reach
       it on every aspect ratio (wide desktop and tall phones alike) */
    const baseY = horizonY + Math.max(64, this.H * 0.19) * (0.7 + 0.3 * u) * 0.84;
    const layers = [
      { par: 0.05, amp: 0.19, colorTop: "#2a2f58", colorBot: "#1b2042", pines: false, pineEvery: 0, haze: 0 },
      { par: 0.13, amp: 0.115, colorTop: "#181d3a", colorBot: "#111530", pines: true, pineEvery: 0.8, haze: 0.3 },
      { par: 0.26, amp: 0.07, colorTop: "#0d1126", colorBot: "#080b1a", pines: true, pineEvery: 0.5, haze: 0.55 },
    ];

    for (let L = 0; L < layers.length; L++) {
      const layer = layers[L];
      const ampPx = Math.max(64, this.H * layer.amp) * (0.7 + 0.3 * u);
      const pts: { x: number; y: number; wx: number }[] = [];
      const stepPx = 8;
      for (let px = -24; px <= W + 24; px += stepPx) {
        const wx = camX * layer.par + (px - W * 0.5) / zoom;
        const h = this.ridgeShape(wx, L, seed);
        pts.push({ x: px, y: baseY - h * ampPx + (L - 1) * 10 * u, wx });
      }

      /* body */
      ctx.beginPath();
      ctx.moveTo(pts[0].x, baseY + 400);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(pts[pts.length - 1].x, baseY + 400);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, baseY - ampPx * 1.1, 0, baseY + 70);
      g.addColorStop(0, layer.colorTop);
      g.addColorStop(1, layer.colorBot);
      ctx.fillStyle = g;
      ctx.fill();

      /* moonlit rim light along the crest */
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.strokeStyle = L === 0 ? "rgba(176,188,255,0.26)" : L === 1 ? "rgba(150,164,236,0.12)" : "rgba(140,150,220,0.08)";
      ctx.lineWidth = L === 0 ? 1.6 : 1.2;
      ctx.stroke();

      if (layer.pines) {
        const cell = layer.pineEvery;
        const spanL = camX * layer.par + (-W * 0.5 - 24) / zoom;
        const spanR = camX * layer.par + (W * 0.5 + 24) / zoom;
        const k0 = Math.floor(spanL / cell);
        const k1 = Math.ceil(spanR / cell);
        ctx.fillStyle = L === 1 ? "#10152e" : "#080b18";
        for (let k = k0; k <= k1; k++) {
          const h1 = hash01(k * 7 + L * 31, seed ^ 0x9e3779b9);
          if (h1 > 0.7) continue;
          const wx = k * cell + hash01(k * 3 + 1, seed ^ 0x85ebca6b) * cell * 0.8;
          const px = W * 0.5 + (wx - camX * layer.par) * zoom;
          const h = this.ridgeShape(wx, L, seed);
          const py = baseY - h * ampPx + (L - 1) * 10 * u + 2;
          const treeH = (L === 1 ? 15 + h1 * 11 : 21 + h1 * 14) * u;
          const treeW = treeH * 0.36;
          ctx.beginPath();
          ctx.moveTo(px, py - treeH);
          ctx.lineTo(px + treeW * 0.42, py - treeH * 0.62);
          ctx.lineTo(px + treeW * 0.24, py - treeH * 0.62);
          ctx.lineTo(px + treeW * 0.66, py - treeH * 0.32);
          ctx.lineTo(px + treeW * 0.36, py - treeH * 0.32);
          ctx.lineTo(px + treeW, py + 3);
          ctx.lineTo(px - treeW, py + 3);
          ctx.lineTo(px - treeW * 0.36, py - treeH * 0.32);
          ctx.lineTo(px - treeW * 0.66, py - treeH * 0.32);
          ctx.lineTo(px - treeW * 0.24, py - treeH * 0.62);
          ctx.lineTo(px - treeW * 0.42, py - treeH * 0.62);
          ctx.closePath();
          ctx.fill();
        }
      }

      /* atmospheric haze layer in front of each ridge */
      if (layer.haze > 0) {
        const hz = ctx.createLinearGradient(0, baseY - ampPx * 0.9, 0, baseY + 40);
        hz.addColorStop(0, "rgba(110,108,180,0)");
        hz.addColorStop(1, `rgba(110,104,170,${(0.2 * layer.haze).toFixed(3)})`);
        ctx.fillStyle = hz;
        ctx.fillRect(0, baseY - ampPx, W, ampPx + 40);
      }
    }

    /* valley mist between ridges and playfield */
    const mist = ctx.createLinearGradient(0, baseY - 90, 0, baseY + 90);
    mist.addColorStop(0, "rgba(130,118,180,0)");
    mist.addColorStop(0.55, "rgba(130,114,170,0.15)");
    mist.addColorStop(1, "rgba(130,114,170,0)");
    ctx.fillStyle = mist;
    ctx.fillRect(0, baseY - 90, W, 180);
  }

  /* ---------------------------------------------------------------- */
  /*  Pickups                                                          */
  /* ---------------------------------------------------------------- */

  private drawPickups(
    ctx: CanvasRenderingContext2D,
    sim: Simulation,
    left: number,
    right: number,
    time: number,
    zoom: number,
    sx: (x: number) => number,
    sy: (y: number) => number,
  ): void {
    const list = pickupsInRange(sim.seed, left - 1, right + 1, sim.collected);
    for (const p of list) {
      const px = sx(p.x);
      const py = sy(p.y);
      if (px < -60 || px > this.W + 60) continue;

      if (p.kind === "coin") {
        const bob = Math.sin(time * 2.6 + p.x * 0.9) * 0.07;
        const cy = py - bob * zoom;
        const R = TUNING.pickups.coinRadius * zoom;
        /* glow */
        const glow = ctx.createRadialGradient(px, cy, R * 0.2, px, cy, R * 2.6);
        glow.addColorStop(0, "rgba(255,196,80,0.34)");
        glow.addColorStop(1, "rgba(255,180,60,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(px, cy, R * 2.6, 0, TAU);
        ctx.fill();

        const spin = Math.cos(time * 3.1 + p.x * 0.7);
        const rx = R * Math.max(0.16, Math.abs(spin));
        ctx.save();
        ctx.translate(px, cy);
        const g = ctx.createLinearGradient(-rx, -R, rx, R);
        g.addColorStop(0, "#fff3c4");
        g.addColorStop(0.45, "#ffc64d");
        g.addColorStop(1, "#c97a16");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, R, 0, 0, TAU);
        ctx.fill();
        ctx.lineWidth = Math.max(1.2, R * 0.11);
        ctx.strokeStyle = "#9a5a0c";
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.58, R * 0.58, 0, 0, TAU);
        ctx.strokeStyle = "rgba(255,246,206,0.75)";
        ctx.lineWidth = Math.max(1, R * 0.08);
        ctx.stroke();
        if (spin > 0) {
          ctx.fillStyle = "rgba(255,255,240,0.75)";
          ctx.beginPath();
          ctx.ellipse(-rx * 0.3, -R * 0.35, rx * 0.16, R * 0.2, -0.5, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      } else {
        const bob = Math.sin(time * 2.1 + p.x * 0.4) * 0.09;
        const cy = py - bob * zoom;
        const R = TUNING.pickups.fuelRadius * zoom;
        const pulse = 0.72 + 0.28 * Math.sin(time * 3 + p.x);
        const glow = ctx.createRadialGradient(px, cy, R * 0.3, px, cy, R * 3);
        glow.addColorStop(0, `rgba(70,230,205,${(0.3 * pulse).toFixed(3)})`);
        glow.addColorStop(1, "rgba(60,210,190,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(px, cy, R * 3, 0, TAU);
        ctx.fill();

        ctx.save();
        ctx.translate(px, cy);
        ctx.scale(zoom, -zoom);
        ctx.rotate(Math.sin(time * 1.7 + p.x) * 0.07);
        /* body */
        const w = 0.64;
        const h = 0.82;
        const bodyGrad = ctx.createLinearGradient(-w / 2, h / 2, w / 2, -h / 2);
        bodyGrad.addColorStop(0, "#5ff0d8");
        bodyGrad.addColorStop(0.45, "#1fb3a2");
        bodyGrad.addColorStop(1, "#0c5f66");
        ctx.fillStyle = bodyGrad;
        this.roundRect(ctx, -w / 2, -h / 2, w, h, 0.1);
        ctx.fill();
        ctx.strokeStyle = "#07353c";
        ctx.lineWidth = 0.045;
        ctx.stroke();
        /* cream band */
        ctx.fillStyle = "rgba(255,241,214,0.92)";
        this.roundRect(ctx, -w / 2 + 0.05, -0.13, w - 0.1, 0.26, 0.04);
        ctx.fill();
        /* lightning bolt */
        ctx.fillStyle = "#123f45";
        ctx.beginPath();
        ctx.moveTo(0.06, 0.1);
        ctx.lineTo(-0.1, -0.02);
        ctx.lineTo(0.0, -0.02);
        ctx.lineTo(-0.05, -0.12);
        ctx.lineTo(0.11, 0.02);
        ctx.lineTo(0.01, 0.02);
        ctx.closePath();
        ctx.fill();
        /* cap & handle */
        ctx.fillStyle = "#ff7a55";
        this.roundRect(ctx, -0.13, h / 2 - 0.02, 0.26, 0.11, 0.04);
        ctx.fill();
        ctx.strokeStyle = "#ff9a78";
        ctx.lineWidth = 0.06;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-0.1, h / 2 + 0.05);
        ctx.quadraticCurveTo(0.05, h / 2 + 0.22, 0.22, h / 2 + 0.02);
        ctx.stroke();
        /* highlight */
        ctx.strokeStyle = "rgba(255,255,255,0.32)";
        ctx.lineWidth = 0.04;
        ctx.beginPath();
        ctx.moveTo(-w / 2 + 0.09, 0.28);
        ctx.lineTo(-w / 2 + 0.09, -0.24);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  /* ---------------------------------------------------------------- */
  /*  Vehicle                                                          */
  /* ---------------------------------------------------------------- */

  private drawVehicle(
    ctx: CanvasRenderingContext2D,
    v: Vehicle,
    time: number,
    zoom: number,
    sx: (x: number) => number,
    sy: (y: number) => number,
    live: boolean,
  ): void {
    const vx = sx(v.x);
    const vy = sy(v.y);
    const c = Math.cos(v.angle);
    const s = Math.sin(v.angle);

    /* headlight beam (additive, in screen space) */
    if (live) {
      const lx = v.x + 1.26 * c - 0.12 * s;
      const ly = v.y + 1.26 * s - 0.12 * c;
      const ox = sx(lx);
      const oy = sy(ly);
      const beamLen = 10.5 * zoom;
      const spread = 0.2;
      const a1 = v.angle + spread;
      const a2 = v.angle - spread;
      const ex1 = ox + Math.cos(a1) * beamLen;
      const ey1 = oy - Math.sin(a1) * beamLen;
      const ex2 = ox + Math.cos(a2) * beamLen;
      const ey2 = oy - Math.sin(a2) * beamLen;
      const mx = ox + Math.cos(v.angle) * beamLen * 0.55;
      const my = oy - Math.sin(v.angle) * beamLen * 0.55;
      const bg = ctx.createLinearGradient(ox, oy, mx, my);
      bg.addColorStop(0, "rgba(255,232,170,0.24)");
      bg.addColorStop(0.4, "rgba(255,222,155,0.1)");
      bg.addColorStop(0.8, "rgba(255,214,145,0.025)");
      bg.addColorStop(1, "rgba(255,210,140,0)");
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ex1, ey1);
      ctx.lineTo(ex2, ey2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(vx, vy);
    ctx.scale(zoom, -zoom);
    ctx.rotate(v.angle);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    /* ---- suspension & wheels ---- */
    for (let i = 0; i < 2; i++) {
      const a = ANCHORS[i];
      const w = v.wheels[i];
      const dx = w.cx - v.x;
      const dy = w.cy - v.y;
      const lx = dx * c + dy * s;
      const ly = -dx * s + dy * c;

      /* lower arm */
      ctx.strokeStyle = "#1a1b24";
      ctx.lineWidth = 0.075;
      ctx.beginPath();
      ctx.moveTo(-0.48, -0.22);
      ctx.lineTo(lx, ly);
      ctx.stroke();

      /* coilover */
      const ax = a.x;
      const ay = a.y;
      const segs = 7;
      ctx.strokeStyle = "#ffb14a";
      ctx.lineWidth = 0.045;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      for (let k = 1; k <= segs; k++) {
        const t = k / (segs + 1);
        const px = lerp(ax, lx, t);
        const py = lerp(ay, ly, t);
        const nx = -(ly - ay);
        const ny = lx - ax;
        const nl = Math.hypot(nx, ny) || 1;
        const side = k % 2 === 0 ? 1 : -1;
        ctx.lineTo(px + (nx / nl) * 0.075 * side, py + (ny / nl) * 0.075 * side);
      }
      ctx.lineTo(lx, ly);
      ctx.stroke();
      ctx.strokeStyle = "#2b2c36";
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(lx, ly);
      ctx.stroke();

      /* wheel */
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(-w.spin);
      const R = TUNING.suspension.wheelRadius;
      /* tire */
      ctx.fillStyle = "#07080d";
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "#191a24";
      ctx.lineWidth = 0.05;
      ctx.stroke();
      /* tread blocks */
      ctx.strokeStyle = "#2a2b37";
      ctx.lineWidth = 0.07;
      for (let k = 0; k < 10; k++) {
        const a2 = (k / 10) * TAU;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a2) * (R - 0.1), Math.sin(a2) * (R - 0.1));
        ctx.lineTo(Math.cos(a2) * (R - 0.025), Math.sin(a2) * (R - 0.025));
        ctx.stroke();
      }
      /* moonlit rim arc */
      ctx.strokeStyle = "rgba(255,214,170,0.16)";
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      ctx.arc(0, 0, R - 0.04, 0.35, 1.55);
      ctx.stroke();
      /* rim */
      const rim = ctx.createRadialGradient(-0.07, 0.07, 0.02, 0, 0, 0.27);
      rim.addColorStop(0, "#f0b269");
      rim.addColorStop(0.6, "#b9712f");
      rim.addColorStop(1, "#6b3d16");
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(0, 0, 0.27, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "#3a210c";
      ctx.lineWidth = 0.035;
      ctx.stroke();
      /* spokes */
      ctx.strokeStyle = "#2c1a0b";
      ctx.lineWidth = 0.06;
      for (let k = 0; k < 5; k++) {
        const a2 = (k / 5) * TAU;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a2) * 0.08, Math.sin(a2) * 0.08);
        ctx.lineTo(Math.cos(a2) * 0.24, Math.sin(a2) * 0.24);
        ctx.stroke();
      }
      ctx.fillStyle = "#1a1109";
      ctx.beginPath();
      ctx.arc(0, 0, 0.075, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    /* ---- mudguards ---- */
    ctx.strokeStyle = "#8f3a17";
    ctx.lineWidth = 0.075;
    ctx.beginPath();
    ctx.arc(ANCHORS[0].x, ANCHORS[0].y - 0.2, 0.55, Math.PI * 0.62, Math.PI * 1.15);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ANCHORS[1].x, ANCHORS[1].y - 0.2, 0.55, Math.PI * 0.88, Math.PI * 1.4);
    ctx.stroke();

    /* ---- rear engine block ---- */
    ctx.fillStyle = "#1c1d27";
    this.roundRect(ctx, -1.3, -0.14, 0.62, 0.34, 0.07);
    ctx.fill();
    ctx.strokeStyle = "#3d3f4f";
    ctx.lineWidth = 0.03;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(-1.2 + k * 0.11, 0.06);
      ctx.lineTo(-1.2 + k * 0.11, 0.19);
      ctx.stroke();
    }
    /* exhaust */
    ctx.strokeStyle = "#4b4d5c";
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    ctx.moveTo(-1.12, -0.12);
    ctx.lineTo(-1.4, -0.02);
    ctx.stroke();
    ctx.fillStyle = "#101118";
    ctx.beginPath();
    ctx.arc(-1.41, -0.02, 0.055, 0, TAU);
    ctx.fill();

    /* ---- underbody ---- */
    ctx.fillStyle = "#12131b";
    this.roundRect(ctx, -1.2, -0.32, 2.38, 0.12, 0.05);
    ctx.fill();

    /* ---- main shell ---- */
    const shell = ctx.createLinearGradient(0, 0.28, 0, -0.3);
    shell.addColorStop(0, "#ff9147");
    shell.addColorStop(0.35, "#ec6a2a");
    shell.addColorStop(1, "#a23c14");
    ctx.fillStyle = shell;
    ctx.beginPath();
    ctx.moveTo(-1.24, -0.18);
    ctx.lineTo(-1.3, 0.04);
    ctx.quadraticCurveTo(-1.26, 0.18, -1.02, 0.21);
    ctx.lineTo(-0.62, 0.23);
    ctx.lineTo(-0.3, 0.12);
    ctx.lineTo(0.36, 0.14);
    ctx.quadraticCurveTo(0.62, 0.2, 0.86, 0.25);
    ctx.lineTo(1.16, 0.2);
    ctx.quadraticCurveTo(1.3, 0.16, 1.31, 0.02);
    ctx.lineTo(1.25, -0.2);
    ctx.lineTo(0.7, -0.27);
    ctx.lineTo(-0.7, -0.27);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#3d1908";
    ctx.lineWidth = 0.032;
    ctx.stroke();

    /* cream racing stripes */
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-1.24, -0.18);
    ctx.lineTo(-1.3, 0.04);
    ctx.quadraticCurveTo(-1.26, 0.18, -1.02, 0.21);
    ctx.lineTo(-0.62, 0.23);
    ctx.lineTo(-0.3, 0.12);
    ctx.lineTo(0.36, 0.14);
    ctx.quadraticCurveTo(0.62, 0.2, 0.86, 0.25);
    ctx.lineTo(1.16, 0.2);
    ctx.quadraticCurveTo(1.3, 0.16, 1.31, 0.02);
    ctx.lineTo(1.25, -0.2);
    ctx.lineTo(0.7, -0.27);
    ctx.lineTo(-0.7, -0.27);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = "rgba(247,231,200,0.94)";
    ctx.beginPath();
    ctx.moveTo(-1.4, 0.06);
    ctx.lineTo(1.4, 0.12);
    ctx.lineTo(1.4, 0.01);
    ctx.lineTo(-1.4, -0.05);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(247,231,200,0.75)";
    ctx.beginPath();
    ctx.moveTo(-1.4, -0.1);
    ctx.lineTo(1.4, -0.04);
    ctx.lineTo(1.4, -0.085);
    ctx.lineTo(-1.4, -0.145);
    ctx.closePath();
    ctx.fill();
    /* lower shading */
    const shade = ctx.createLinearGradient(0, -0.05, 0, -0.3);
    shade.addColorStop(0, "rgba(30,10,0,0)");
    shade.addColorStop(1, "rgba(30,10,0,0.42)");
    ctx.fillStyle = shade;
    ctx.fillRect(-1.4, -0.34, 2.8, 0.3);
    ctx.restore();

    /* bolt / racing emblem on the door */
    ctx.fillStyle = "#8c3411";
    ctx.beginPath();
    ctx.moveTo(0.72, 0.06);
    ctx.lineTo(0.56, -0.04);
    ctx.lineTo(0.64, -0.04);
    ctx.lineTo(0.58, -0.13);
    ctx.lineTo(0.78, -0.01);
    ctx.lineTo(0.69, -0.01);
    ctx.closePath();
    ctx.fill();

    /* rivets / panel line */
    ctx.strokeStyle = "rgba(60,20,5,0.45)";
    ctx.lineWidth = 0.022;
    ctx.beginPath();
    ctx.moveTo(0.42, -0.24);
    ctx.lineTo(0.42, 0.14);
    ctx.stroke();

    /* front bull bar */
    ctx.strokeStyle = "#262833";
    ctx.lineWidth = 0.075;
    ctx.beginPath();
    ctx.moveTo(1.24, -0.26);
    ctx.lineTo(1.42, -0.24);
    ctx.quadraticCurveTo(1.5, -0.08, 1.42, 0.08);
    ctx.lineTo(1.27, 0.1);
    ctx.stroke();

    /* headlight — radial glow instead of a shadowBlur (cheaper inside the
       zoomed/scaled car transform, and identical on every GPU) */
    const hg = ctx.createRadialGradient(1.27, 0.1, 0.02, 1.27, 0.1, 0.46);
    hg.addColorStop(0, "rgba(255,214,130,0.8)");
    hg.addColorStop(0.45, "rgba(255,200,110,0.22)");
    hg.addColorStop(1, "rgba(255,190,100,0)");
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(1.27, 0.1, 0.46, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#fff4c8";
    ctx.beginPath();
    ctx.ellipse(1.27, 0.1, 0.075, 0.095, 0.15, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#5a3a1c";
    ctx.lineWidth = 0.03;
    ctx.stroke();

    /* tail light */
    const tg = ctx.createRadialGradient(-1.3, 0.07, 0.01, -1.3, 0.07, 0.3);
    tg.addColorStop(0, "rgba(255,96,72,0.75)");
    tg.addColorStop(1, "rgba(255,80,60,0)");
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(-1.3, 0.07, 0.3, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ff5a44";
    this.roundRect(ctx, -1.325, 0.0, 0.06, 0.14, 0.025);
    ctx.fill();

    /* ---- roll cage ---- */
    ctx.strokeStyle = "#1c1e28";
    ctx.lineWidth = 0.085;
    ctx.beginPath();
    ctx.moveTo(-1.08, 0.17);
    ctx.lineTo(-0.64, 0.62);
    ctx.quadraticCurveTo(-0.2, 0.68, 0.16, 0.66);
    ctx.lineTo(0.5, 0.17);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-0.64, 0.62);
    ctx.lineTo(-0.92, 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0.16, 0.66);
    ctx.lineTo(0.06, 0.16);
    ctx.stroke();
    /* cage highlight */
    ctx.strokeStyle = "rgba(140,150,190,0.4)";
    ctx.lineWidth = 0.025;
    ctx.beginPath();
    ctx.moveTo(-0.6, 0.645);
    ctx.quadraticCurveTo(-0.2, 0.7, 0.14, 0.68);
    ctx.stroke();

    /* ---- driver ---- */
    /* torso */
    ctx.fillStyle = "#24424d";
    this.roundRect(ctx, -0.24, 0.2, 0.36, 0.36, 0.11);
    ctx.fill();
    ctx.strokeStyle = "#122229";
    ctx.lineWidth = 0.028;
    ctx.stroke();
    /* scarf / harness stripe */
    ctx.strokeStyle = "#e8d9b8";
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(-0.2, 0.42);
    ctx.lineTo(0.08, 0.3);
    ctx.stroke();
    /* arm to steering wheel */
    ctx.strokeStyle = "#2c505c";
    ctx.lineWidth = 0.085;
    ctx.beginPath();
    ctx.moveTo(0.05, 0.46);
    ctx.quadraticCurveTo(0.22, 0.44, 0.34, 0.36);
    ctx.stroke();
    ctx.fillStyle = "#d9b48f";
    ctx.beginPath();
    ctx.arc(0.35, 0.36, 0.055, 0, TAU);
    ctx.fill();
    /* steering wheel */
    ctx.strokeStyle = "#111219";
    ctx.lineWidth = 0.045;
    ctx.beginPath();
    ctx.moveTo(0.3, 0.18);
    ctx.lineTo(0.37, 0.37);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0.4, 0.39, 0.055, 0.12, 0.25, 0, TAU);
    ctx.stroke();

    /* helmet — matches the physics head hitbox at (-0.1, 0.8) r 0.21 */
    const hx = TUNING.chassis.headLocal.x;
    const hy = TUNING.chassis.headLocal.y;
    const hr = TUNING.chassis.headRadius;
    const helm = ctx.createRadialGradient(hx - hr * 0.35, hy + hr * 0.4, hr * 0.15, hx, hy, hr);
    helm.addColorStop(0, "#fffaf0");
    helm.addColorStop(0.55, "#efe4cf");
    helm.addColorStop(1, "#b9ac95");
    ctx.fillStyle = helm;
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#4e4739";
    ctx.lineWidth = 0.03;
    ctx.stroke();
    /* amber stripe over the top */
    ctx.strokeStyle = "#f08a33";
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.arc(hx, hy, hr * 0.82, Math.PI * 0.62, Math.PI * 1.15);
    ctx.stroke();
    /* visor */
    ctx.fillStyle = "#0c1320";
    ctx.beginPath();
    ctx.ellipse(hx + hr * 0.5, hy - hr * 0.04, hr * 0.56, hr * 0.36, -0.12, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "rgba(150,205,255,0.55)";
    ctx.beginPath();
    ctx.ellipse(hx + hr * 0.62, hy + hr * 0.04, hr * 0.2, hr * 0.1, -0.25, 0, TAU);
    ctx.fill();
    /* chin strap */
    ctx.strokeStyle = "#3a3226";
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    ctx.moveTo(hx - hr * 0.6, hy - hr * 0.72);
    ctx.lineTo(hx - hr * 0.1, hy - hr * 0.98);
    ctx.stroke();

    /* idle exhaust shimmer for menu */
    if (!live && Math.sin(time * 6) > 0.6) {
      ctx.fillStyle = "rgba(200,200,215,0.18)";
      ctx.beginPath();
      ctx.arc(-1.52, 0.02 + Math.sin(time * 3) * 0.04, 0.09, 0, TAU);
      ctx.fill();
    }

    ctx.restore();
  }

  /* ---------------------------------------------------------------- */
  /*  Particles & floaters                                             */
  /* ---------------------------------------------------------------- */

  private updateAndDrawParticles(
    ctx: CanvasRenderingContext2D,
    sim: Simulation,
    dt: number,
    mode: "menu" | "game",
    zoom: number,
    sx: (x: number) => number,
    sy: (y: number) => number,
    time: number,
  ): void {
    const v = sim.vehicle;
    const seed = sim.seed;

    /* continuous dust + exhaust while driving */
    if (mode === "game" && dt > 0 && sim.phase === "playing") {
      const speed = Math.hypot(v.vx, v.vy);
      const w = v.wheels[0];
      if (w.contact && speed > 2.5) {
        const rate = clamp(speed * 0.55 + v.driveSlip * 22, 0, 34);
        this.dustAcc += dt * rate;
        while (this.dustAcc >= 1) {
          this.dustAcc -= 1;
          const gx = w.cx - w.nx * TUNING.suspension.wheelRadius;
          const gy = w.cy - w.ny * TUNING.suspension.wheelRadius;
          const life = 0.5 + Math.random() * 0.55;
          const back = -Math.sign(v.vx || 1) * (0.6 + Math.random() * 1.8);
          this.pushParticle({
            x: gx + (Math.random() - 0.5) * 0.3,
            y: gy + 0.08,
            vx: v.vx * 0.16 + back,
            vy: 0.5 + Math.random() * 1.3,
            life,
            maxLife: life,
            size: 0.13 + Math.random() * 0.22 + v.driveSlip * 0.15,
            kind: "dust",
            rot: 0,
            vr: 0,
            grav: 0.9,
            drag: 1.6,
          });
        }
      }
      if (!v.airborne && sim.engineOn && speed > 1) {
        this.smokeAcc += dt * 9;
        while (this.smokeAcc >= 1) {
          this.smokeAcc -= 1;
          const c = Math.cos(v.angle);
          const s = Math.sin(v.angle);
          const ex = v.x - 1.4 * c + 0.02 * s;
          const ey = v.y - 1.4 * s - 0.02 * c;
          const life = 0.45 + Math.random() * 0.35;
          this.pushParticle({
            x: ex,
            y: ey + 0.04,
            vx: v.vx * 0.25 - 0.6 - Math.random() * 0.6,
            vy: 0.5 + Math.random() * 0.6,
            life,
            maxLife: life,
            size: 0.1 + Math.random() * 0.12,
            kind: "smoke",
            rot: 0,
            vr: 0,
            grav: -0.6,
            drag: 1.9,
          });
        }
      }
    }

    /* update */
    if (dt > 0) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vy -= p.grav * dt;
        const d = Math.exp(-p.drag * dt);
        p.vx *= d;
        p.vy *= d;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        /* dust and smoke settle on the surface rather than falling through it */
        if ((p.kind === "dust" || p.kind === "smoke") && p.vy < 0) {
          const gy = terrainHeight(p.x, seed) + 0.05;
          if (p.y < gy) {
            p.y = gy;
            p.vy = 0;
            p.vx *= 0.9;
          }
        }
      }
      for (let i = this.floaters.length - 1; i >= 0; i--) {
        const f = this.floaters[i];
        f.life -= dt;
        if (f.life <= 0) this.floaters.splice(i, 1);
        else f.y += f.vy * dt;
      }
    }

    /* draw */
    ctx.save();
    for (const p of this.particles) {
      const px = sx(p.x);
      const py = sy(p.y);
      if (px < -40 || px > this.W + 40 || py < -40 || py > this.H + 40) continue;
      const t = p.life / p.maxLife;
      const r = Math.max(0.6, p.size * zoom * (p.kind === "dust" || p.kind === "smoke" ? 1.5 - t * 0.5 : 1));
      if (p.kind === "dust") {
        ctx.fillStyle = `rgba(168,148,128,${(0.32 * t).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, TAU);
        ctx.fill();
      } else if (p.kind === "smoke") {
        ctx.fillStyle = `rgba(150,155,180,${(0.22 * t).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, TAU);
        ctx.fill();
      } else if (p.kind === "gold") {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = `rgba(255,208,96,${(0.9 * t).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, TAU);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === "teal") {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = `rgba(86,240,214,${(0.9 * t).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, TAU);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === "ember") {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(p.rot);
        ctx.fillStyle = `rgba(255,${Math.round(120 + 90 * t)},60,${(0.95 * t).toFixed(3)})`;
        ctx.fillRect(-r, -r * 0.35, r * 2.2, r * 0.7);
        ctx.restore();
      } else {
        ctx.fillStyle = `rgba(220,225,255,${(0.8 * t).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
    void time;
  }

  private drawFloaters(
    ctx: CanvasRenderingContext2D,
    dt: number,
    zoom: number,
    sx: (x: number) => number,
    sy: (y: number) => number,
  ): void {
    void dt;
    for (const f of this.floaters) {
      const t = f.life / f.maxLife;
      const px = sx(f.x);
      const py = sy(f.y) - (1 - t) * 6;
      const alpha = Math.min(1, t * 2.4);
      const size = clamp(f.size * zoom * 0.62, 14, 46) * (1 + (1 - t) * 0.12);
      ctx.save();
      ctx.font = `700 ${size.toFixed(1)}px Cinzel, Georgia, serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(3, size * 0.14);
      ctx.strokeStyle = "rgba(8,8,18,0.75)";
      ctx.lineJoin = "round";
      ctx.strokeText(f.text, px, py);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, px, py);
      ctx.restore();
    }
  }
}
