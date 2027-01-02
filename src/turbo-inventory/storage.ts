import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  type Transaction,
  type Unsubscribe,
} from "firebase/firestore";
import { turboWorkspaceId } from "@/dash/workspace";
import { inventoryDb } from "./firebase";
import {
  hasInventory,
  parseDatabase,
} from "./parse";
import {
  assembleInventory,
  assembleInventoryFromDocs,
  chunkSales,
  IMAGES_DOC_ID,
  imagesDocumentPayload,
  salesChunkCount,
  salesChunkDocId,
  STOCK_DOC_ID,
  stockDocumentPayload,
} from "./stockLayout";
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

export function inventoryCol() {
  return collection(
    inventoryDb(),
    "workspaces",
    turboWorkspaceId(),
    "inventory",
  );
}

export function sharedStockRef() {
  return doc(inventoryCol(), STOCK_DOC_ID);
}

function salesChunkRef(index: number) {
  return doc(inventoryCol(), salesChunkDocId(index));
}

function imagesRef() {
  return doc(inventoryCol(), IMAGES_DOC_ID);
}

export function watchInventory(
  onData: (database: InventoryDatabase) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    inventoryCol(),
    (snapshot) => {
      const docs: Record<string, unknown> = {};
      for (const entry of snapshot.docs) docs[entry.id] = entry.data();
      onData(assembleInventoryFromDocs(docs));
    },
    (error) => onError?.(error),
  );
}

async function readInventoryDocs() {
  const snap = await getDocs(inventoryCol());
  const docs: Record<string, unknown> = {};
  for (const entry of snap.docs) docs[entry.id] = entry.data();
  return assembleInventoryFromDocs(docs);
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

export async function readInventoryTx(tx: Transaction) {
  const stockSnap = await tx.get(sharedStockRef());
  const stock = stockSnap.data() || {};
  const chunkCount = salesChunkCount(stock);
  const salesChunks = [];
  for (let index = 0; index < chunkCount; index += 1) {
    const snap = await tx.get(salesChunkRef(index));
    salesChunks.push(snap.data() || { sales: [] });
  }
  const imagesSnap = await tx.get(imagesRef());
  return {
    database: assembleInventory({
      stock,
      salesChunks: chunkCount > 0 ? salesChunks : undefined,
      images: imagesSnap.data(),
    }),
    salesChunks: chunkCount,
  };
}

export function writeInventoryTx(
  tx: Transaction,
  database: InventoryDatabase,
  previousChunks: number,
) {
  const chunks = chunkSales(database.sales);
  tx.set(sharedStockRef(), {
    ...stockDocumentPayload(database, chunks.length),
    updatedAt: new Date().toISOString(),
  });
  chunks.forEach((sales, index) => {
    tx.set(salesChunkRef(index), {
      sales,
      updatedAt: new Date().toISOString(),
    });
  });
  for (let index = chunks.length; index < previousChunks; index += 1) {
    tx.delete(salesChunkRef(index));
  }
  tx.set(imagesRef(), {
    ...imagesDocumentPayload(database),
    updatedAt: new Date().toISOString(),
  });
}

export async function transactDatabase(
  recipe: (current: InventoryDatabase) => InventoryDatabase,
): Promise<InventoryDatabase> {
  const next = await runTransaction(inventoryDb(), async (tx) => {
    const current = await readInventoryTx(tx);
    const updated = parseDatabase(recipe(current.database));
    writeInventoryTx(tx, updated, current.salesChunks);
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
  const shared = await readInventoryDocs();
  if (hasInventory(shared)) return shared;

  const personalSnap = await getDoc(doc(inventoryDb(), "inventories", uid));
  let source = personalSnap.exists()
    ? parseDatabase(personalSnap.data())
    : emptyDatabase();
  if (!hasInventory(source)) source = loadDatabase();
  if (!hasInventory(source)) return shared;

  return runTransaction(inventoryDb(), async (tx) => {
    const current = await readInventoryTx(tx);
    if (hasInventory(current.database)) return current.database;
    writeInventoryTx(tx, source, current.salesChunks);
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

