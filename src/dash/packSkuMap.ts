import { PRESET_COSTS } from "./streamTypes";

export type PackSkuMap = Record<string, string>;

export function normalizePackSkus(raw: unknown): PackSkuMap {
  const next: PackSkuMap = {};
  if (!raw || typeof raw !== "object") return next;
  for (const name of PRESET_COSTS) {
    const value = (raw as Record<string, unknown>)[name];
    if (typeof value === "string" && value.trim()) next[name] = value.trim();
  }
  return next;
}
