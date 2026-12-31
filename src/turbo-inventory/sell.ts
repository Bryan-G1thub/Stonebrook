import { barcodesMatch } from "./barcode";
import { costOfNextUnit, bottomLot, unitsOnHand } from "./stack";
import type { InventoryDatabase, Sale, StockLocation } from "./types";

function bottomLotForSell(
  lots: InventoryDatabase["lots"],
  barcode: string,
  locations?: StockLocation[],
) {
  if (!locations || locations.length === 0) return bottomLot(lots, barcode);
  for (const location of locations) {
    const lot = bottomLot(lots, barcode, location);
    if (lot) return lot;
  }
  return null;
}

function onHandForSell(
  lots: InventoryDatabase["lots"],
  barcode: string,
  locations?: StockLocation[],
) {
  if (!locations || locations.length === 0) return unitsOnHand(lots, barcode);
  return locations.reduce(
    (sum, location) => sum + unitsOnHand(lots, barcode, location),
    0,
  );
}

function storedBarcode(database: InventoryDatabase, scanned: string) {
  const product = database.products.find((item) => barcodesMatch(item.barcode, scanned));
  if (product) return product.barcode;
  const lot = database.lots.find((item) => barcodesMatch(item.barcode, scanned));
  return lot?.barcode ?? null;
}

export type SellResult =
  | {
      status: "sold";
      database: InventoryDatabase;
      name: string;
      unitCostCents: number;
      remaining: number;
    }
  | { status: "missing" }
  | { status: "empty"; name: string };

export function showLabel(showDate: string, channel: string) {
  const [, month, day] = showDate.split("-");
  const when = month && day ? `${Number(month)}/${Number(day)}` : showDate;
  return `${when} · ${channel.trim()}`;
}

export function sellOneUnit(
  database: InventoryDatabase,
  barcode: string,
  show: { date: string; channel: string },
  id: string,
  soldAt: string,
  locations?: StockLocation[],
): SellResult {
  const channel = show.channel.trim();
  if (!show.date || !channel) return { status: "missing" };

  const code = storedBarcode(database, barcode);
  if (!code) return { status: "missing" };

  const name =
    database.products.find((product) => product.barcode === code)?.name ?? "";
  const lot = bottomLotForSell(database.lots, code, locations);
  if (!lot) {
    return name ? { status: "empty", name } : { status: "missing" };
  }

  const unitCostCents = costOfNextUnit(lot);
  const sale: Sale = {
    id,
    barcode: code,
    lotId: lot.id,
    unitCostCents,
    stream: showLabel(show.date, channel),
    showDate: show.date,
    channel,
    soldAt,
  };
  const lots = database.lots.map((entry) =>
    entry.id === lot.id ? { ...entry, remaining: entry.remaining - 1 } : entry,
  );
  const next: InventoryDatabase = {
    ...database,
    lots,
    sales: [sale, ...database.sales],
  };

  return {
    status: "sold",
    database: next,
    name: name || barcode,
    unitCostCents,
    remaining: onHandForSell(lots, code, locations),
  };
}

export const OFF_STREAM_CHANNEL = "Off-stream sale";

export type RemoveResult =
  | {
      status: "removed";
      database: InventoryDatabase;
      name: string;
      remaining: number;
      removed: number;
    }
  | { status: "missing" }
  | { status: "empty"; name: string }
  | { status: "short"; name: string; onHand: number };

export function removeUnits(
  database: InventoryDatabase,
  barcode: string,
  qty: number,
  note: string,
  soldAt: string,
  batchId: string,
  sale?: { date: string },
  locations?: StockLocation[],
): RemoveResult {
  const trimmed = note.trim();
  const qtyWanted = Math.max(0, Math.floor(qty));
  if ((!trimmed && !sale) || qtyWanted <= 0) return { status: "missing" };

  const code = storedBarcode(database, barcode);
  if (!code) return { status: "missing" };

  const name =
    database.products.find((product) => product.barcode === code)?.name ?? "";
  const onHand = onHandForSell(database.lots, code, locations);
  if (onHand <= 0) {
    return name ? { status: "empty", name } : { status: "missing" };
  }
  if (qtyWanted > onHand) {
    return { status: "short", name: name || barcode, onHand };
  }

  let lots = database.lots.slice();
  let sales = database.sales.slice();
  let left = qtyWanted;
  while (left > 0) {
    const lot = bottomLotForSell(lots, code, locations);
    if (!lot) break;
    const unitCostCents = costOfNextUnit(lot);
    const entry: Sale = {
      id: `${batchId}-${left}`,
      barcode: code,
      lotId: lot.id,
      unitCostCents,
      soldAt,
      batchId,
      ...(sale
        ? {
            stream: showLabel(sale.date, OFF_STREAM_CHANNEL),
            showDate: sale.date,
            channel: OFF_STREAM_CHANNEL,
            kind: "show" as const,
            ...(trimmed ? { note: trimmed } : {}),
          }
        : {
            stream: `Removed · ${trimmed}`,
            channel: "Removed",
            kind: "remove" as const,
            note: trimmed,
          }),
    };
    sales = [entry, ...sales];
    lots = lots.map((entry) =>
      entry.id === lot.id ? { ...entry, remaining: entry.remaining - 1 } : entry,
    );
    left -= 1;
  }

  if (left > 0) {
    return { status: "short", name: name || barcode, onHand };
  }

  return {
    status: "removed",
    database: { ...database, lots, sales },
    name: name || barcode,
    remaining: onHandForSell(lots, code, locations),
    removed: qtyWanted,
  };
}

function restoreSaleLots(
  lots: InventoryDatabase["lots"],
  sales: Sale[],
) {
  const restored = new Map<string, number>();
  for (const sale of sales) {
    restored.set(sale.lotId, (restored.get(sale.lotId) || 0) + 1);
  }
  return lots.map((lot) => {
    const add = restored.get(lot.id) || 0;
    if (!add || lot.quantity <= 0) return lot;
    return {
      ...lot,
      remaining: Math.min(lot.quantity, lot.remaining + add),
    };
  });
}

export function undoSale(database: InventoryDatabase, saleId: string): InventoryDatabase {
  const sale = database.sales.find((entry) => entry.id === saleId);
  if (!sale) return database;

  const batch =
    sale.kind !== "break" && sale.batchId
      ? database.sales.filter((entry) => entry.batchId === sale.batchId)
      : [sale];
  const ids = new Set(batch.map((entry) => entry.id));

  return {
    ...database,
    sales: database.sales.filter((entry) => !ids.has(entry.id)),
    lots: restoreSaleLots(database.lots, batch),
  };
}
