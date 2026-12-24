import { doc, getDoc, runTransaction } from "firebase/firestore";
import { turboWorkspaceId } from "@/dash/workspace";
import { inventoryDb } from "./firebase";
import {
  hasInventory,
  inventoryPayload,
  parseDatabase,
} from "./parse";
import {
  emptyDatabase,
  type InventoryDatabase,
  type Product,
} from "./types";

export { hasInventory, parseDatabase } from "./parse";

const STORAGE_KEY = "turbo-inventory:v1";

function isBrowser() {
  return typeof window !== "undefined";
}

export function sharedStockRef() {
  return doc(
    inventoryDb(),
    "workspaces",
    turboWorkspaceId(),
    "inventory",
    "stock",
  );
}

export function loadDatabase(): InventoryDatabase {
  if (!isBrowser()) return emptyDatabase();

  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return emptyDatabase();

  try {
    return parseDatabase(JSON.parse(raw));
  } catch {
    return emptyDatabase();
  }
}

export function cacheDatabaseLocally(database: InventoryDatabase) {
  if (!isBrowser()) return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(parseDatabase(database)));
}

export async function transactDatabase(
  recipe: (current: InventoryDatabase) => InventoryDatabase,
): Promise<InventoryDatabase> {
  const ref = sharedStockRef();
  const next = await runTransaction(inventoryDb(), async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists() ? parseDatabase(snap.data()) : emptyDatabase();
    const updated = parseDatabase(recipe(current));
    tx.set(ref, {
      ...inventoryPayload(updated),
      updatedAt: new Date().toISOString(),
    });
    return updated;
  });
  cacheDatabaseLocally(next);
  return next;
}

/** @deprecated use transactDatabase — kept so old call sites fail loudly if missed */
export function saveDatabase(database: InventoryDatabase) {
  cacheDatabaseLocally(database);
  void transactDatabase(() => database);
}

export async function migrateSharedInventory(uid: string) {
  const ref = sharedStockRef();
  const sharedSnap = await getDoc(ref);
  const shared = sharedSnap.exists()
    ? parseDatabase(sharedSnap.data())
    : emptyDatabase();
  if (hasInventory(shared)) return shared;

  const personalSnap = await getDoc(doc(inventoryDb(), "inventories", uid));
  let source = personalSnap.exists()
    ? parseDatabase(personalSnap.data())
    : emptyDatabase();
  if (!hasInventory(source)) source = loadDatabase();
  if (!hasInventory(source)) return shared;

  return runTransaction(inventoryDb(), async (tx) => {
    const again = await tx.get(ref);
    const current = again.exists()
      ? parseDatabase(again.data())
      : emptyDatabase();
    if (hasInventory(current)) return current;
    tx.set(ref, {
      ...inventoryPayload(source),
      updatedAt: new Date().toISOString(),
      migratedFrom: uid,
    });
    return source;
  });
}

export function rememberChannel(channels: string[], channel: string) {
  const name = channel.trim();
  if (!name) return channels;
  return [
    name,
    ...channels.filter((entry) => entry.toLowerCase() !== name.toLowerCase()),
  ].slice(0, 12);
}

export function generateId() {
  return crypto.randomUUID();
}

export function upsertProduct(
  products: Product[],
  barcode: string,
  name: string,
  imageUrl?: string | null,
  sku?: string | null,
  imageManual?: boolean,
) {
  const updatedAt = new Date().toISOString();
  const exists = products.some((product) => product.barcode === barcode);
  if (!exists) {
    return [
      ...products,
      {
        barcode,
        name,
        updatedAt,
        ...(imageUrl ? { imageUrl } : {}),
        ...(sku ? { sku } : {}),
        ...(imageManual ? { imageManual: true } : {}),
      },
    ];
  }
  return products.map((product) => {
    if (product.barcode !== barcode) return product;
    return {
      ...product,
      name,
      updatedAt,
      ...(imageUrl !== undefined ? { imageUrl: imageUrl || null } : {}),
      ...(sku ? { sku } : {}),
      ...(imageManual !== undefined ? { imageManual } : {}),
    };
  });
}
