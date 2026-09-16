import { normalizeSet, type OutputPreset, type SurpriseSet } from "./types";

const SETS_KEY = "bids:surprise-sets";
const PRESETS_KEY = "bids:output-presets";

function isBrowser() {
  return typeof window !== "undefined";
}

export function loadSets(): SurpriseSet[] {
  if (!isBrowser()) return [];

  const raw = localStorage.getItem(SETS_KEY);
  if (!raw) return [];

  try {
    return (JSON.parse(raw) as SurpriseSet[]).map(normalizeSet);
  } catch {
    return [];
  }
}

export function saveSets(sets: SurpriseSet[]) {
  if (!isBrowser()) return;
  localStorage.setItem(SETS_KEY, JSON.stringify(sets));
}

export function loadPresets(): OutputPreset[] {
  if (!isBrowser()) return [];

  const raw = localStorage.getItem(PRESETS_KEY);
  if (!raw) return [];

  try {
    return JSON.parse(raw) as OutputPreset[];
  } catch {
    return [];
  }
}

export function savePresets(presets: OutputPreset[]) {
  if (!isBrowser()) return;
  localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
}

export function generateId() {
  return crypto.randomUUID();
}
