import "./style.css";
import {
  MAX_UPGRADE_LEVEL,
  UPGRADE_DEFS,
  UPGRADE_KEYS,
  upgradeCost,
  upgradeFraction,
} from "./game/config";
import type { UpgradeKey } from "./game/config";
import { Simulation } from "./game/simulation";
import type { EndReason, SimEvent } from "./game/simulation";
import { Renderer } from "./game/renderer";
import { GameAudio } from "./game/audio";
import { loadSave, writeSave } from "./game/storage";
import { terrainHeight } from "./game/terrain";

/* ------------------------------------------------------------------ */
/*  DOM handles                                                        */
/* ------------------------------------------------------------------ */

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const canvas = $<HTMLCanvasElement>("game");
const hud = $("hud");
const menu = $("menu");
const pauseOverlay = $("pause");
const garageOverlay = $("garage");
const endOverlay = $("end");
const touch = $("touch");

const fuelCard = $("fuelCard");
const fuelFill = $("fuelFill");
const fuelNum = $("fuelNum");
const fuelWarn = $("fuelWarn");
const coastWarn = $("coastWarn");
const distNum = $("distNum");
const bestNum = $("bestNum");
const coinRun = $("coinRun");
const walletNum = $("walletNum");
const speedNum = $("speedNum");
const stuntsBox = $("stunts");

const menuBest = $("menuBest");
const menuWallet = $("menuWallet");
const menuRuns = $("menuRuns");

const btnStart = $<HTMLButtonElement>("btnStart");
const btnGarageMenu = $<HTMLButtonElement>("btnGarageMenu");
const btnMuteMenu = $<HTMLButtonElement>("btnMuteMenu");
const btnMuteHud = $<HTMLButtonElement>("btnMuteHud");
const btnPause = $<HTMLButtonElement>("btnPause");
const btnResume = $<HTMLButtonElement>("btnResume");
const btnRestartPause = $<HTMLButtonElement>("btnRestartPause");
const btnGaragePause = $<HTMLButtonElement>("btnGaragePause");
const btnMenuPause = $<HTMLButtonElement>("btnMenuPause");
const btnGarageClose = $<HTMLButtonElement>("btnGarageClose");
const btnAgain = $<HTMLButtonElement>("btnAgain");
const btnGarageEnd = $<HTMLButtonElement>("btnGarageEnd");
const btnMenuEnd = $<HTMLButtonElement>("btnMenuEnd");
const upgradeList = $("upgradeList");
const garageWallet = $("garageWallet");
const endPanel = endOverlay.querySelector(".panel") as HTMLElement;
const endEyebrow = $("endEyebrow");
const endTitle = $("endTitle");
const endSub = $("endSub");
const endDist = $("endDist");
const endBest = $("endBest");
const endCoins = $("endCoins");
const endSpeed = $("endSpeed");
const endAir = $("endAir");
const endFlips = $("endFlips");
const touchGas = $<HTMLButtonElement>("touchGas");
const touchBrake = $<HTMLButtonElement>("touchBrake");

/* ------------------------------------------------------------------ */
/*  Game state                                                         */
/* ------------------------------------------------------------------ */

type State = "menu" | "playing" | "paused" | "garage" | "ended";

const MENU_SEED = 1337;
const save = loadSave();
const audio = new GameAudio();
audio.setMuted(save.muted);

const params = new URLSearchParams(window.location.search);
const fixedSeed = Math.floor(Number(params.get("seed"))) || 0;

const menuSim = new Simulation(MENU_SEED, save.upgrades);
const sim = new Simulation(MENU_SEED, save.upgrades);
const renderer = new Renderer(canvas);

let state: State = "menu";
let garageReturn: "menu" | "paused" | "ended" = "menu";

const keys = { gas: false, brake: false };
const touchHeld = { gas: false, brake: false };
const isTouch =
  window.matchMedia("(pointer: coarse)").matches || (navigator.maxTouchPoints ?? 0) > 0;
if (isTouch) document.body.classList.add("is-touch");

/* ------------------------------------------------------------------ */
/*  Persistence helpers                                                */
/* ------------------------------------------------------------------ */

let saveTimer: number | undefined;

function persist(): void {
  if (saveTimer !== undefined) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    writeSave(save);
  }, 250);
}

function flushSave(): void {
  if (saveTimer !== undefined) {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  writeSave(save);
}

window.addEventListener("pagehide", flushSave);
window.addEventListener("beforeunload", flushSave);

/* ------------------------------------------------------------------ */
/*  Small UI helpers                                                   */
/* ------------------------------------------------------------------ */

function show(el: HTMLElement, on: boolean): void {
  el.classList.toggle("hidden", !on);
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function fmt(n: number): string {
  return Math.floor(n).toLocaleString("en-US");
}

function clearInputs(): void {
  keys.gas = false;
  keys.brake = false;
  touchHeld.gas = false;
  touchHeld.brake = false;
  touchGas.classList.remove("active");
  touchBrake.classList.remove("active");
}

function gasDown(): boolean {
  return keys.gas || touchHeld.gas;
}

function brakeDown(): boolean {
  return keys.brake || touchHeld.brake;
}

/* ------------------------------------------------------------------ */
/*  Menu / state sync                                                  */
/* ------------------------------------------------------------------ */

function updateMenuMeta(): void {
  setText(menuBest, `${fmt(save.bestDistance)} m`);
  setText(menuWallet, save.coins.toLocaleString("en-US"));
  setText(menuRuns, save.totalRuns.toLocaleString("en-US"));
}

function syncMute(): void {
  for (const b of [btnMuteMenu, btnMuteHud]) {
    b.classList.toggle("is-muted", save.muted);
    b.setAttribute("aria-pressed", String(save.muted));
    b.setAttribute("aria-label", save.muted ? "Unmute sound" : "Mute sound");
    b.title = save.muted ? "Sound off (M)" : "Sound on (M)";
  }
}

function syncUi(): void {
  show(menu, state === "menu");
  show(hud, state !== "menu");
  show(pauseOverlay, state === "paused");
  show(garageOverlay, state === "garage");
  show(endOverlay, state === "ended");
  show(touch, state === "playing" && isTouch);
  document.body.dataset.state = state;
}

/* ------------------------------------------------------------------ */
/*  Run lifecycle                                                      */
/* ------------------------------------------------------------------ */

function startRun(): void {
  audio.unlock();
  audio.click();
  flushSave();

  const seed = fixedSeed || Math.floor(Math.random() * 0x7ffffffe) + 1;
  sim.reset(seed, save.upgrades);
  renderer.resetCamera(sim);
  stuntsBox.innerHTML = "";
  clearInputs();

  state = "playing";
  syncUi();
  updateHud();
}

function pauseGame(): void {
  if (state !== "playing") return;
  state = "paused";
  clearInputs();
  audio.click();
  syncUi();
}

function resumeGame(): void {
  if (state !== "paused") return;
  state = "playing";
  audio.click();
  syncUi();
}

function goMenu(): void {
  flushSave();
  clearInputs();
  audio.click();
  menuSim.reset(MENU_SEED, save.upgrades);
  renderer.resetCamera(menuSim);
  state = "menu";
  syncUi();
  updateMenuMeta();
}

function endRun(reason: EndReason): void {
  const isBest = sim.distance > save.bestDistance;
  if (isBest) save.bestDistance = Math.floor(sim.distance);
  save.totalRuns += 1;
  flushSave();

  endPanel.classList.toggle("is-crash", reason === "crash");
  endPanel.classList.toggle("is-fuel", reason === "fuel");
  if (reason === "crash") {
    endEyebrow.textContent = "HELMET MET DIRT";
    endTitle.textContent = "Wipeout";
    endSub.textContent = "The ridge claims another rider. Dust yourself off and climb back in.";
  } else {
    endEyebrow.textContent = "THE TANK RAN DRY";
    endTitle.textContent = "Out of Fuel";
    endSub.textContent = "The engine coughed, coasted, and gave up the ghost. Grab the teal cans next time.";
  }
  endDist.textContent = `${fmt(sim.distance)} m`;
  endBest.textContent = isBest && sim.distance > 5 ? "★ NEW BEST" : `Best ${fmt(save.bestDistance)} m`;
  endBest.classList.toggle("is-new", isBest && sim.distance > 5);
  endCoins.textContent = `+${sim.runCoins.toLocaleString("en-US")}`;
  endSpeed.textContent = `${Math.round(sim.topSpeed * 3.6)} km/h`;
  endAir.textContent = `${sim.bestAir.toFixed(2)} s`;
  endFlips.textContent = `${sim.flips}`;

  state = "ended";
  clearInputs();
  syncUi();
  updateMenuMeta();
  updateHud();
  if (reason === "fuel") audio.fanfare();
}

/* ------------------------------------------------------------------ */
/*  HUD                                                                */
/* ------------------------------------------------------------------ */

function updateHud(): void {
  const frac = sim.fuelFraction;
  fuelFill.style.width = `${(frac * 100).toFixed(1)}%`;
  const low = frac <= 0.25 && frac > 0.001 && !sim.outOfFuel;
  const empty = sim.outOfFuel || frac <= 0.001;
  fuelCard.classList.toggle("low", low);
  fuelCard.classList.toggle("empty", empty);
  setText(fuelNum, empty ? "EMPTY" : `${Math.ceil(sim.fuel)}`);
  setText(distNum, fmt(sim.distance));
  setText(bestNum, fmt(Math.max(save.bestDistance, sim.distance)));
  setText(coinRun, sim.runCoins.toLocaleString("en-US"));
  setText(walletNum, save.coins.toLocaleString("en-US"));
  setText(speedNum, `${Math.round(Math.hypot(sim.vehicle.vx, sim.vehicle.vy) * 3.6)}`);
  show(fuelWarn, low && sim.phase === "playing");
  show(coastWarn, sim.outOfFuel && sim.phase === "playing");
}

function showStuntPopup(label: string, coins: number): void {
  while (stuntsBox.children.length >= 3) stuntsBox.firstElementChild?.remove();
  const el = document.createElement("div");
  el.className = "stunt-pop";
  const l = document.createElement("div");
  l.className = "stunt-label";
  l.textContent = label;
  const c = document.createElement("div");
  c.className = "stunt-coins";
  c.textContent = `+${coins} coins`;
  el.append(l, c);
  stuntsBox.appendChild(el);
  window.setTimeout(() => el.remove(), 1800);
}

/* ------------------------------------------------------------------ */
/*  Simulation events                                                  */
/* ------------------------------------------------------------------ */

function handleEvent(ev: SimEvent): void {
  switch (ev.type) {
    case "coin":
      save.coins += ev.value;
      persist();
      renderer.emitCoin(ev.x, ev.y, ev.value);
      audio.coin();
      break;
    case "fuel":
      renderer.emitFuel(ev.x, ev.y, ev.amount, ev.resumed);
      audio.fuel(ev.resumed);
      break;
    case "lowfuel":
      audio.lowFuel();
      break;
    case "outoffuel":
      audio.outOfFuel();
      renderer.emitOutOfFuel(sim.vehicle.x, sim.vehicle.y);
      break;
    case "takeoff":
      break;
    case "land": {
      const gy = terrainHeight(ev.x, sim.seed);
      renderer.emitLand(ev.x, gy, ev.impact);
      audio.land(ev.impact);
      break;
    }
    case "stunt":
      save.coins += ev.coins;
      persist();
      renderer.emitStunt(ev.x, ev.y, ev.label, ev.coins);
      audio.stunt(ev.flips, ev.kind === "air");
      showStuntPopup(ev.label, ev.coins);
      break;
    case "crash":
      renderer.emitCrash(ev.x, ev.y);
      audio.crash();
      break;
    case "end":
      endRun(ev.reason);
      break;
  }
}

/* ------------------------------------------------------------------ */
/*  Garage                                                             */
/* ------------------------------------------------------------------ */

const ICONS: Record<UpgradeKey, string> = {
  engine:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v2.6M12 17.9v2.6M3.5 12h2.6M17.9 12h2.6M6 6l1.9 1.9M16.1 16.1 18 18M18 6l-1.9 1.9M7.9 16.1 6 18"/></svg>',
  suspension:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.5h10M8.5 6.5h7l-7 2.6 7 2.6-7 2.6 7 2.6h-7"/><path d="M12 17v3.5M8 20.5h8"/></svg>',
  tires:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="3"/><path d="M12 3.8v5.2M12 15v5.2M3.8 12H9M15 12h5.2"/></svg>',
};

interface EffectRow {
  label: string;
  cur: string;
  next: string | null;
}

function effectRows(key: UpgradeKey, level: number): EffectRow[] {
  const def = UPGRADE_DEFS[key];
  const pct = (lvl: number, bonus: number): string => `+${Math.round(upgradeFraction(lvl, def.halfPoint) * bonus * 100)}%`;
  const row = (label: string, bonus: number): EffectRow => ({
    label,
    cur: pct(level, bonus),
    next: level < MAX_UPGRADE_LEVEL ? pct(level + 1, bonus) : null,
  });
  if (key === "engine") return [row("Torque", def.torqueBonus), row("Top speed", def.speedBonus)];
  if (key === "suspension") return [row("Travel", def.travelBonus), row("Damping", def.dampingBonus)];
  return [row("Grip", def.gripBonus)];
}

function renderGarage(): void {
  garageWallet.textContent = save.coins.toLocaleString("en-US");
  upgradeList.innerHTML = "";
  for (const key of UPGRADE_KEYS) {
    const def = UPGRADE_DEFS[key];
    const level = save.upgrades[key];
    const maxed = level >= MAX_UPGRADE_LEVEL;
    const cost = upgradeCost(key, level);
    const canBuy = !maxed && save.coins >= cost;

    const card = document.createElement("article");
    card.className = "upgrade-card";
    card.dataset.key = key;

    const head = document.createElement("div");
    head.className = "up-card-head";
    const icon = document.createElement("div");
    icon.className = "up-icon";
    icon.innerHTML = ICONS[key];
    const titles = document.createElement("div");
    titles.className = "up-titles";
    const tag = document.createElement("div");
    tag.className = "up-tag";
    tag.textContent = def.tagline;
    const name = document.createElement("h3");
    name.className = "up-name";
    name.textContent = def.name;
    titles.append(tag, name);
    const lvl = document.createElement("div");
    lvl.className = "up-level";
    lvl.innerHTML = `LV ${level}<span>/${MAX_UPGRADE_LEVEL}</span>`;
    head.append(icon, titles, lvl);

    const desc = document.createElement("p");
    desc.className = "up-desc";
    desc.textContent = def.blurb;

    const pips = document.createElement("div");
    pips.className = "pips";
    for (let i = 0; i < MAX_UPGRADE_LEVEL; i++) {
      const pip = document.createElement("i");
      pip.className = i < level ? "pip on" : "pip";
      pips.appendChild(pip);
    }

    const effects = document.createElement("div");
    effects.className = "up-effects";
    for (const r of effectRows(key, level)) {
      const row = document.createElement("div");
      row.className = "eff-row";
      const lab = document.createElement("span");
      lab.textContent = r.label;
      const val = document.createElement("strong");
      val.textContent = r.cur;
      if (r.next) {
        const nx = document.createElement("em");
        nx.textContent = `→ ${r.next}`;
        val.appendChild(nx);
      }
      row.append(lab, val);
      effects.appendChild(row);
    }

    const buy = document.createElement("button");
    buy.className = "up-buy" + (maxed ? " is-max" : canBuy ? " can-buy" : " cant-buy");
    buy.dataset.buy = key;
    buy.disabled = !canBuy;
    if (maxed) {
      buy.textContent = "Maxed Out";
    } else {
      const dot = document.createElement("span");
      dot.className = "coin-dot";
      const label = document.createElement("span");
      label.textContent = `${cost.toLocaleString("en-US")}`;
      const sub = document.createElement("small");
      sub.textContent = canBuy ? "Upgrade" : "Locked";
      buy.append(dot, label, sub);
    }
    buy.addEventListener("click", () => buyUpgrade(key));

    card.append(head, desc, pips, effects, buy);
    upgradeList.appendChild(card);
  }
}

function buyUpgrade(key: UpgradeKey): void {
  const level = save.upgrades[key];
  if (level >= MAX_UPGRADE_LEVEL) return;
  const cost = upgradeCost(key, level);
  audio.unlock();
  if (save.coins < cost) {
    audio.denied();
    return;
  }
  save.coins -= cost;
  save.upgrades[key] = level + 1;
  flushSave();
  /* upgrades apply instantly, even mid-run */
  sim.applyUpgrades(save.upgrades);
  menuSim.applyUpgrades(save.upgrades);
  audio.upgrade();
  const scroller = garageOverlay.querySelector(".panel") as HTMLElement;
  const scrollTop = scroller.scrollTop;
  renderGarage();
  scroller.scrollTop = scrollTop;
  updateMenuMeta();
  updateHud();
}

function openGarage(from: "menu" | "paused" | "ended"): void {
  audio.unlock();
  audio.click();
  garageReturn = from;
  clearInputs();
  state = "garage";
  renderGarage();
  syncUi();
  const scroller = garageOverlay.querySelector(".panel") as HTMLElement;
  scroller.scrollTop = 0;
}

function closeGarage(): void {
  audio.click();
  state = garageReturn;
  syncUi();
}

/* ------------------------------------------------------------------ */
/*  Sound                                                              */
/* ------------------------------------------------------------------ */

function toggleMute(): void {
  save.muted = !save.muted;
  audio.unlock();
  audio.setMuted(save.muted);
  syncMute();
  persist();
  if (!save.muted) audio.click();
}

/* ------------------------------------------------------------------ */
/*  Buttons                                                            */
/* ------------------------------------------------------------------ */

function wireButton(btn: HTMLButtonElement, fn: () => void): void {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    btn.blur();
    fn();
  });
}

wireButton(btnStart, startRun);
wireButton(btnGarageMenu, () => openGarage("menu"));
wireButton(btnMuteMenu, toggleMute);
wireButton(btnMuteHud, toggleMute);
wireButton(btnPause, pauseGame);
wireButton(btnResume, resumeGame);
wireButton(btnRestartPause, startRun);
wireButton(btnGaragePause, () => openGarage("paused"));
wireButton(btnMenuPause, goMenu);
wireButton(btnGarageClose, closeGarage);
wireButton(btnAgain, startRun);
wireButton(btnGarageEnd, () => openGarage("ended"));
wireButton(btnMenuEnd, goMenu);

/* ------------------------------------------------------------------ */
/*  Keyboard                                                           */
/* ------------------------------------------------------------------ */

window.addEventListener("keydown", (e) => {
  const code = e.code;
  if (code === "ArrowRight" || code === "KeyD") {
    keys.gas = true;
    e.preventDefault();
    return;
  }
  if (code === "ArrowLeft" || code === "KeyA") {
    keys.brake = true;
    e.preventDefault();
    return;
  }
  if (e.repeat) return;

  if (code === "Escape" || code === "KeyP") {
    if (state === "playing") pauseGame();
    else if (state === "paused") resumeGame();
    else if (state === "garage") closeGarage();
    e.preventDefault();
    return;
  }
  if (code === "KeyR") {
    if (state === "paused" || state === "ended") startRun();
    return;
  }
  if (code === "KeyM") {
    toggleMute();
    return;
  }
  if (code === "Enter" || code === "Space") {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "BUTTON" || target.tagName === "INPUT")) return;
    if (state === "menu") {
      startRun();
      e.preventDefault();
    } else if (state === "paused") {
      resumeGame();
      e.preventDefault();
    } else if (state === "ended") {
      startRun();
      e.preventDefault();
    } else if (state === "playing" && code === "Space") {
      e.preventDefault();
    }
  }
});

window.addEventListener("keyup", (e) => {
  const code = e.code;
  if (code === "ArrowRight" || code === "KeyD") keys.gas = false;
  if (code === "ArrowLeft" || code === "KeyA") keys.brake = false;
});

window.addEventListener("blur", () => {
  keys.gas = false;
  keys.brake = false;
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (state === "playing") pauseGame();
    flushSave();
  }
});

/* ------------------------------------------------------------------ */
/*  Touch pedals                                                       */
/* ------------------------------------------------------------------ */

function wirePedal(btn: HTMLButtonElement, key: "gas" | "brake"): void {
  const down = (e: PointerEvent): void => {
    e.preventDefault();
    audio.unlock();
    if (state !== "playing") return;
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    touchHeld[key] = true;
    btn.classList.add("active");
  };
  const up = (e: PointerEvent): void => {
    e.preventDefault();
    touchHeld[key] = false;
    btn.classList.remove("active");
  };
  btn.addEventListener("pointerdown", down);
  btn.addEventListener("pointerup", up);
  btn.addEventListener("pointercancel", up);
  btn.addEventListener("lostpointercapture", up);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
}

wirePedal(touchGas, "gas");
wirePedal(touchBrake, "brake");

/* first touch anywhere also unlocks audio on mobile */
window.addEventListener(
  "pointerdown",
  () => {
    audio.unlock();
    document.body.classList.add("is-touch");
  },
  { passive: true },
);

/* ------------------------------------------------------------------ */
/*  Main loop — fixed-step simulation, free-running render             */
/* ------------------------------------------------------------------ */

let last = performance.now();
let clock = 0;

function frame(now: number): void {
  const dtRaw = (now - last) / 1000;
  last = now;
  const dt = Math.min(Math.max(dtRaw, 0), 0.1);
  clock += dt;

  const showingMenu = state === "menu" || (state === "garage" && garageReturn === "menu");

  if (state === "playing") {
    sim.advance(dt, { gas: gasDown(), brake: brakeDown() });
    for (const ev of sim.drainEvents()) handleEvent(ev);
    updateHud();

    const v = sim.vehicle;
    const on = sim.engineOn && sim.phase === "playing";
    const load = on ? Math.min(1, (gasDown() ? 0.6 : 0.1) + v.driveSlip * 0.6) : 0;
    audio.updateEngine(v.engineRpm, load, on, sim.outOfFuel ? 0.82 : 1);

    renderer.render(sim, dt, clock, "game");
  } else if (showingMenu) {
    audio.updateEngine(0, 0, false);
    renderer.render(menuSim, dt, clock, "menu");
  } else {
    audio.updateEngine(0, 0, false);
    /* frozen while paused or shopping; particles settle after a wipeout */
    renderer.render(sim, state === "ended" ? dt : 0, clock, "game");
  }

  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ */
/*  Boot                                                               */
/* ------------------------------------------------------------------ */

renderer.resetCamera(menuSim);
syncMute();
updateMenuMeta();
syncUi();
updateHud();
requestAnimationFrame((now) => {
  last = now;
  requestAnimationFrame(frame);
});
