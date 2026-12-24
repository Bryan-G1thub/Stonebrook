import { doc, getDoc, onSnapshot, setDoc, type Unsubscribe } from "firebase/firestore";
import { inventoryDb } from "@/turbo-inventory/firebase";
import { parseDatabase } from "@/turbo-inventory/parse";
import { namesExactMatch } from "@/turbo-inventory/names";
import { PRESET_COSTS } from "./streamTypes";
import { turboWorkspaceId } from "./workspace";
import type { Product } from "@/turbo-inventory/types";
import { normalizePackSkus, type PackSkuMap } from "./packSkuMap";

export type { PackSkuMap };
export { normalizePackSkus };

function metaRef() {
  return doc(inventoryDb(), "workspaces", turboWorkspaceId());
}

export async function loadPackSkus(): Promise<PackSkuMap> {
  const snap = await getDoc(metaRef());
  return normalizePackSkus(snap.data()?.packSkus);
}

export function watchPackSkus(
  onData: (skus: PackSkuMap) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    metaRef(),
    (snap) => onData(normalizePackSkus(snap.data()?.packSkus)),
    (error) => onError?.(error),
  );
}

export async function savePackSku(presetName: string, barcode: string | null) {
  const current = await loadPackSkus();
  if (!(PRESET_COSTS as readonly string[]).includes(presetName)) return current;
  const next = { ...current };
  if (barcode && barcode.trim()) next[presetName] = barcode.trim();
  else delete next[presetName];
  await setDoc(
    metaRef(),
    { packSkus: next, updatedAt: new Date().toISOString() },
    { merge: true },
  );
  return next;
}

export async function autoBindExactPackSkus(products: Product[]) {
  const current = await loadPackSkus();
  let changed = false;
  const next = { ...current };
  for (const preset of PRESET_COSTS) {
    if (next[preset]) continue;
    const hit = products.find((product) => namesExactMatch(product.name, preset));
    if (!hit) continue;
    next[preset] = hit.barcode;
    changed = true;
  }
  if (changed) {
    await setDoc(
      metaRef(),
      { packSkus: next, updatedAt: new Date().toISOString() },
      { merge: true },
    );
  }
  return next;
}

export function productsFromStock(data: unknown) {
  return parseDatabase(data).products;
}
