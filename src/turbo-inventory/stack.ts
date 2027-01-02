import type { Lot, StockLocation } from "./types";

export function lotLocation(lot: Lot): StockLocation {
  if (lot.location === "turbo-tcg" || lot.location === "auctions") {
    return lot.location;
  }
  return "main";
}

export function lotsForBarcode(
  lots: Lot[],
  barcode: string,
  location?: StockLocation,
) {
  return lots.filter(
    (lot) =>
      lot.barcode === barcode &&
      (location == null || lotLocation(lot) === location),
  );
}

export function newestFirst(lots: Lot[]) {
  return lots.slice().sort((a, b) => {
    if (a.createdAt === b.createdAt) return b.id.localeCompare(a.id);
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** Oldest units still on hand. A sale consumes this layer first. */
export function bottomLot(
  lots: Lot[],
  barcode: string,
  location?: StockLocation,
) {
  return lotsForBarcode(lots, barcode, location)
    .filter((lot) => lot.remaining > 0)
    .sort((a, b) => {
      if (a.createdAt === b.createdAt) return a.id.localeCompare(b.id);
      return a.createdAt.localeCompare(b.createdAt);
    })[0] ?? null;
}

export function unitsOnHand(
  lots: Lot[],
  barcode?: string,
  location?: StockLocation,
) {
  const source = barcode
    ? lotsForBarcode(lots, barcode, location)
    : location
      ? lots.filter((lot) => lotLocation(lot) === location)
      : lots;
  return source.reduce((sum, lot) => sum + lot.remaining, 0);
}

/** Cost of the next unit, keeping the lot's total exact when it does not divide evenly. */
export function costOfNextUnit(lot: Lot) {
  if (lot.remaining <= 0 || lot.quantity <= 0) return 0;
  const before = Math.round((lot.totalCostCents * lot.remaining) / lot.quantity);
  const after = Math.round((lot.totalCostCents * (lot.remaining - 1)) / lot.quantity);
  return before - after;
}

export function stockCostCents(lots: Lot[], location?: StockLocation) {
  const source = location
    ? lots.filter((lot) => lotLocation(lot) === location)
    : lots;
  return source.reduce((sum, lot) => {
    if (lot.quantity === 0 || lot.remaining <= 0) return sum;
    return sum + Math.round((lot.totalCostCents * lot.remaining) / lot.quantity);
  }, 0);
}

export function shortageLot(
  lots: Lot[],
  barcode: string,
  location?: StockLocation,
) {
  return (
    lots.find(
      (lot) =>
        lot.barcode === barcode &&
        lot.shortage &&
        (location == null || lotLocation(lot) === location),
    ) ?? null
  );
}
