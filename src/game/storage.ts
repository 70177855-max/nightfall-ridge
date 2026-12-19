import { EMPTY_UPGRADES, MAX_UPGRADE_LEVEL, UPGRADE_KEYS } from "./config";
import type { UpgradeKey, Upgrades } from "./config";

/* ------------------------------------------------------------------ */
/*  Local persistence — coins, upgrades, best distance, mute setting   */
/* ------------------------------------------------------------------ */

export const SAVE_KEY = "nightfall-ridge:save:v1";

export interface SaveData {
  coins: number;
  upgrades: Upgrades;
  bestDistance: number;
  muted: boolean;
  totalRuns: number;
}

export function defaultSave(): SaveData {
  return {
    coins: 0,
    upgrades: { ...EMPTY_UPGRADES },
    bestDistance: 0,
    muted: false,
    totalRuns: 0,
  };
}

function toCount(v: unknown, fallback = 0): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.floor(v));
}

/** Coerce anything that came out of localStorage into a valid save. */
export function sanitizeSave(raw: unknown): SaveData {
  const out = defaultSave();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  out.coins = toCount(r.coins);
  out.bestDistance = toCount(r.bestDistance);
  out.totalRuns = toCount(r.totalRuns);
  out.muted = r.muted === true;
  const up = (r.upgrades ?? {}) as Record<string, unknown>;
  for (const key of UPGRADE_KEYS) {
    const lvl = toCount(up[key]);
    out.upgrades[key as UpgradeKey] = Math.min(MAX_UPGRADE_LEVEL, lvl);
  }
  return out;
}

export function loadSave(): SaveData {
  try {
    const text = window.localStorage.getItem(SAVE_KEY);
    if (!text) return defaultSave();
    return sanitizeSave(JSON.parse(text));
  } catch {
    /* private mode, corrupt JSON, storage disabled — start fresh */
    return defaultSave();
  }
}

export function writeSave(data: SaveData): void {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    /* storage unavailable: the session still works, it just won't persist */
  }
}
