import { barcodesMatch } from "./barcode";
import { costOfNextUnit, bottomLot, unitsOnHand } from "./stack";
import type { InventoryDatabase, Sale } from "./types";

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
): SellResult {
  const channel = show.channel.trim();
  if (!show.date || !channel) return { status: "missing" };

  const code = storedBarcode(database, barcode);
  if (!code) return { status: "missing" };

  const name =
    database.products.find((product) => product.barcode === code)?.name ?? "";
  const lot = bottomLot(database.lots, code);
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
    remaining: unitsOnHand(lots, code),
  };
}

export function undoSale(database: InventoryDatabase, saleId: string): InventoryDatabase {
  const sale = database.sales.find((entry) => entry.id === saleId);
  if (!sale) return database;

  return {
    ...database,
    sales: database.sales.filter((entry) => entry.id !== saleId),
    lots: database.lots.map((lot) =>
      lot.id === sale.lotId && lot.remaining < lot.quantity
        ? { ...lot, remaining: lot.remaining + 1 }
        : lot,
    ),
  };
}
