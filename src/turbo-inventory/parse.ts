import {
  emptyDatabase,
  type InventoryDatabase,
  type InventoryMove,
  type Lot,
  type Product,
  type Sale,
  type ShortageEvent,
  type StockLocation,
} from "./types";

function isLocation(value: unknown): value is StockLocation {
  return value === "main" || value === "turbo-tcg" || value === "auctions";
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
  if (product.imageUrl != null && typeof product.imageUrl !== "string") {
    return false;
  }
  if (product.sku != null && typeof product.sku !== "string") {
    return false;
  }
  if (product.imageManual != null && typeof product.imageManual !== "boolean") {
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
    typeof sale.soldAt === "string" &&
    (sale.note == null || typeof sale.note === "string") &&
    (sale.batchId == null || typeof sale.batchId === "string") &&
    (sale.kind == null ||
      sale.kind === "show" ||
      sale.kind === "break" ||
      sale.kind === "remove")
  );
}

function isLot(value: unknown): value is Lot {
  if (!value || typeof value !== "object") return false;
  const lot = value as Lot;
  if (
    typeof lot.id !== "string" ||
    typeof lot.barcode !== "string" ||
    !Number.isInteger(lot.quantity) ||
    lot.quantity < 0 ||
    !Number.isInteger(lot.remaining) ||
    !Number.isInteger(lot.totalCostCents) ||
    lot.totalCostCents < 0 ||
    typeof lot.createdAt !== "string"
  ) {
    return false;
  }
  if (lot.location != null && !isLocation(lot.location)) {
    return false;
  }
  if (lot.shortage) {
    return lot.quantity === 0 && lot.remaining <= 0;
  }
  return lot.quantity > 0 && lot.remaining >= 0 && lot.remaining <= lot.quantity;
}

function isMove(value: unknown): value is InventoryMove {
  if (!value || typeof value !== "object") return false;
  const move = value as InventoryMove;
  return (
    typeof move.id === "string" &&
    typeof move.barcode === "string" &&
    typeof move.name === "string" &&
    Number.isInteger(move.qty) &&
    move.qty > 0 &&
    isLocation(move.from) &&
    isLocation(move.to) &&
    typeof move.at === "string" &&
    (move.note == null || typeof move.note === "string")
  );
}

function isShortage(value: unknown): value is ShortageEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as ShortageEvent;
  return (
    typeof event.id === "string" &&
    typeof event.productName === "string" &&
    typeof event.barcode === "string" &&
    typeof event.presetName === "string" &&
    Number.isInteger(event.qtyShort) &&
    event.qtyShort > 0 &&
    typeof event.streamName === "string" &&
    typeof event.breakLabel === "string" &&
    Number.isInteger(event.onHandBefore) &&
    Number.isInteger(event.onHandAfter) &&
    typeof event.at === "string"
  );
}

export function parseDatabase(value: unknown): InventoryDatabase {
  if (!value || typeof value !== "object") return emptyDatabase();
  const parsed = value as Partial<InventoryDatabase>;
  return {
    products: Array.isArray(parsed.products)
      ? parsed.products.filter(isProduct)
      : [],
    lots: Array.isArray(parsed.lots) ? parsed.lots.filter(isLot) : [],
    sales: Array.isArray(parsed.sales) ? parsed.sales.filter(isSale) : [],
    channels: Array.isArray(parsed.channels)
      ? parsed.channels.filter(
          (channel): channel is string =>
            typeof channel === "string" && channel.trim().length > 0,
        )
      : [],
    shortages: Array.isArray(parsed.shortages)
      ? parsed.shortages.filter(isShortage)
      : [],
    moves: Array.isArray(parsed.moves) ? parsed.moves.filter(isMove) : [],
    locationsReady: parsed.locationsReady === true,
  };
}

export function hasInventory(database: InventoryDatabase) {
  return (
    database.products.length > 0 ||
    database.lots.length > 0 ||
    database.sales.length > 0 ||
    database.channels.length > 0 ||
    database.shortages.length > 0 ||
    database.moves.length > 0
  );
}

/** Firestore rejects undefined — drop those keys. */
export function inventoryPayload(database: InventoryDatabase) {
  const parsed = parseDatabase(database);
  return JSON.parse(JSON.stringify(parsed)) as InventoryDatabase;
}
