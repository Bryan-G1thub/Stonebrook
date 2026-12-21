import { doc, setDoc } from "firebase/firestore";
import { inventoryDb } from "./firebase";
import {
  emptyDatabase,
  type InventoryDatabase,
  type Lot,
  type Product,
  type Sale,
} from "./types";

const STORAGE_KEY = "turbo-inventory:v1";
let activeUid: string | null = null;

export function setActiveInventoryUser(uid: string | null) {
  activeUid = uid;
}

function isBrowser() {
  return typeof window !== "undefined";
}

function isProduct(value: unknown): value is Product {
  if (!value || typeof value !== "object") return false;
  const product = value as Product;
  if (
    typeof product.barcode !== "string" ||
    product.barcode.trim().length === 0 ||
    typeof product.name !== "string" ||
    typeof product.updatedAt !== "string"
  ) {
    return false;
  }
  if (
    product.imageUrl != null &&
    typeof product.imageUrl !== "string"
  ) {
    return false;
  }
  return true;
}

function isSale(value: unknown): value is Sale {
  if (!value || typeof value !== "object") return false;
  const sale = value as Sale;
  return (
    typeof sale.id === "string" &&
    typeof sale.barcode === "string" &&
    typeof sale.lotId === "string" &&
    Number.isInteger(sale.unitCostCents) &&
    sale.unitCostCents >= 0 &&
    typeof sale.stream === "string" &&
    sale.stream.trim().length > 0 &&
    typeof sale.soldAt === "string"
  );
}

function isLot(value: unknown): value is Lot {
  if (!value || typeof value !== "object") return false;
  const lot = value as Lot;
  return (
    typeof lot.id === "string" &&
    typeof lot.barcode === "string" &&
    Number.isInteger(lot.quantity) &&
    lot.quantity > 0 &&
    Number.isInteger(lot.remaining) &&
    lot.remaining >= 0 &&
    lot.remaining <= lot.quantity &&
    Number.isInteger(lot.totalCostCents) &&
    lot.totalCostCents >= 0 &&
    typeof lot.createdAt === "string"
  );
}

export function parseDatabase(value: unknown): InventoryDatabase {
  if (!value || typeof value !== "object") return emptyDatabase();
  const parsed = value as Partial<InventoryDatabase>;
  return {
    products: Array.isArray(parsed.products) ? parsed.products.filter(isProduct) : [],
    lots: Array.isArray(parsed.lots) ? parsed.lots.filter(isLot) : [],
    sales: Array.isArray(parsed.sales) ? parsed.sales.filter(isSale) : [],
    channels: Array.isArray(parsed.channels)
      ? parsed.channels.filter((channel): channel is string => typeof channel === "string" && channel.trim().length > 0)
      : [],
  };
}

export function hasInventory(database: InventoryDatabase) {
  return (
    database.products.length > 0 ||
    database.lots.length > 0 ||
    database.sales.length > 0 ||
    database.channels.length > 0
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

export function saveDatabase(database: InventoryDatabase) {
  if (!isBrowser()) return;
  const stored = parseDatabase(database);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  if (!activeUid) return;
  void setDoc(doc(inventoryDb(), "inventories", activeUid), {
    ...stored,
    updatedAt: new Date().toISOString(),
  });
}

export function rememberChannel(channels: string[], channel: string) {
  const name = channel.trim();
  if (!name) return channels;
  return [name, ...channels.filter((entry) => entry.toLowerCase() !== name.toLowerCase())].slice(0, 12);
}

export function generateId() {
  return crypto.randomUUID();
}

export function upsertProduct(
  products: Product[],
  barcode: string,
  name: string,
  imageUrl?: string | null,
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
      },
    ];
  }
  return products.map((product) => {
    if (product.barcode !== barcode) return product;
    return {
      ...product,
      name,
      updatedAt,
      ...(imageUrl !== undefined
        ? { imageUrl: imageUrl || null }
        : {}),
    };
  });
}
