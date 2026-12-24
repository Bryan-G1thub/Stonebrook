import { barcodesMatch } from "./barcode";
import { bottomLot, costOfNextUnit, unitsOnHand } from "./stack";
import type { InventoryDatabase, Lot, Sale, ShortageEvent } from "./types";
import { PRESET_COSTS } from "@/dash/streamTypes";

export type PackSkus = Record<string, string>;

export type LastUnmapped = {
  presetName: string;
  qty: number;
  streamId: string;
  roundId: string;
  at: string;
};

function newId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function storedBarcode(database: InventoryDatabase, scanned: string) {
  const product = database.products.find((item) =>
    barcodesMatch(item.barcode, scanned),
  );
  if (product) return product.barcode;
  const lot = database.lots.find((item) => barcodesMatch(item.barcode, scanned));
  return lot?.barcode ?? scanned;
}

function productName(database: InventoryDatabase, barcode: string) {
  return (
    database.products.find((product) => product.barcode === barcode)?.name ||
    barcode
  );
}

function ensureShortageLot(
  lots: Lot[],
  barcode: string,
  createdAt: string,
): { lots: Lot[]; lot: Lot } {
  const existing = lots.find((lot) => lot.barcode === barcode && lot.shortage);
  if (existing) return { lots, lot: existing };
  const lot: Lot = {
    id: `shortage-${barcode}`,
    barcode,
    quantity: 0,
    remaining: 0,
    totalCostCents: 0,
    createdAt,
    shortage: true,
  };
  return { lots: [...lots, lot], lot };
}

function cleanupShortageLots(lots: Lot[]) {
  return lots.filter((lot) => !(lot.shortage && lot.remaining >= 0));
}

export type ConsumeContext = {
  streamId: string;
  streamName: string;
  roundId: string;
  breakLabel: string;
  presetName: string;
  soldAt: string;
};

/** Consume `qty` units FIFO. Remaining FIFO lots first, then a negative shortage lot. */
export function consumeBreakUnits(
  database: InventoryDatabase,
  barcodeRaw: string,
  qty: number,
  ctx: ConsumeContext,
): {
  database: InventoryDatabase;
  fifoCostCents: number;
  shortage: ShortageEvent | null;
} {
  const qtyWanted = Math.max(0, Math.floor(qty));
  if (qtyWanted === 0) {
    return { database, fifoCostCents: 0, shortage: null };
  }

  const barcode = storedBarcode(database, barcodeRaw);
  const onHandBefore = unitsOnHand(database.lots, barcode);
  let lots = database.lots.slice();
  let sales = database.sales.slice();
  let fifoCostCents = 0;
  let left = qtyWanted;

  while (left > 0) {
    const lot = bottomLot(lots, barcode);
    if (lot) {
      const unitCostCents = costOfNextUnit(lot);
      fifoCostCents += unitCostCents;
      const sale: Sale = {
        id: newId(),
        barcode,
        lotId: lot.id,
        unitCostCents,
        stream: ctx.streamName,
        channel: "Main",
        soldAt: ctx.soldAt,
        kind: "break",
        streamId: ctx.streamId,
        roundId: ctx.roundId,
        breakLabel: ctx.breakLabel,
        presetName: ctx.presetName,
      };
      sales = [sale, ...sales];
      lots = lots.map((entry) =>
        entry.id === lot.id
          ? { ...entry, remaining: entry.remaining - 1 }
          : entry,
      );
      left -= 1;
      continue;
    }

    const ensured = ensureShortageLot(lots, barcode, ctx.soldAt);
    lots = ensured.lots.map((entry) =>
      entry.id === ensured.lot.id
        ? { ...entry, remaining: entry.remaining - 1 }
        : entry,
    );
    const sale: Sale = {
      id: newId(),
      barcode,
      lotId: ensured.lot.id,
      unitCostCents: 0,
      stream: ctx.streamName,
      channel: "Main",
      soldAt: ctx.soldAt,
      kind: "break",
      streamId: ctx.streamId,
      roundId: ctx.roundId,
      breakLabel: ctx.breakLabel,
      presetName: ctx.presetName,
    };
    sales = [sale, ...sales];
    left -= 1;
  }

  const onHandAfter = unitsOnHand(lots, barcode);
  const qtyShort = Math.max(
    0,
    Math.max(0, -onHandAfter) - Math.max(0, -onHandBefore),
  );
  let shortages = database.shortages.slice();
  let shortage: ShortageEvent | null = null;
  if (qtyShort > 0) {
    const shortCount = qtyShort;
    shortage = {
      id: newId(),
      productName: productName(database, barcode),
      barcode,
      presetName: ctx.presetName,
      qtyShort: shortCount,
      streamName: ctx.streamName,
      breakLabel: ctx.breakLabel,
      onHandBefore,
      onHandAfter,
      at: ctx.soldAt,
    };
    shortages = [shortage, ...shortages].slice(0, 80);
  }

  return {
    database: { ...database, lots, sales, shortages },
    fifoCostCents,
    shortage,
  };
}

function matchingBreakSales(
  sales: Sale[],
  roundId: string,
  barcode: string,
  presetName: string,
) {
  return sales
    .filter(
      (sale) =>
        sale.kind === "break" &&
        sale.roundId === roundId &&
        sale.presetName === presetName &&
        barcodesMatch(sale.barcode, barcode),
    )
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt) || b.id.localeCompare(a.id));
}

/** Restore the newest break sales for this round+SKU. */
export function restoreBreakUnits(
  database: InventoryDatabase,
  barcodeRaw: string,
  qty: number,
  roundId: string,
  presetName: string,
): { database: InventoryDatabase; fifoCostCents: number } {
  const qtyWanted = Math.max(0, Math.floor(qty));
  const barcode = storedBarcode(database, barcodeRaw);
  const newest = matchingBreakSales(
    database.sales,
    roundId,
    barcode,
    presetName,
  );
  const restore = newest.slice(0, qtyWanted);
  const restoreIds = new Set(restore.map((sale) => sale.id));
  let lots = database.lots.slice();
  for (const sale of restore) {
    lots = lots.map((lot) =>
      lot.id === sale.lotId ? { ...lot, remaining: lot.remaining + 1 } : lot,
    );
  }
  lots = cleanupShortageLots(lots);
  const sales = database.sales.filter((sale) => !restoreIds.has(sale.id));
  const shortages = database.shortages.filter((event) => {
    if (event.barcode !== barcode) return true;
    return unitsOnHand(lots, barcode) < 0;
  });
  const remainingSales = matchingBreakSales(sales, roundId, barcode, presetName);
  const fifoCostCents = remainingSales.reduce(
    (sum, sale) => sum + sale.unitCostCents,
    0,
  );
  return {
    database: { ...database, lots, sales, shortages },
    fifoCostCents,
  };
}

export function fifoCostForLine(
  database: InventoryDatabase,
  roundId: string,
  barcode: string,
  presetName: string,
) {
  return matchingBreakSales(database.sales, roundId, barcode, presetName).reduce(
    (sum, sale) => sum + sale.unitCostCents,
    0,
  );
}

export type ApplyRoundInput = {
  streamId: string;
  streamName: string;
  roundId: string;
  breakLabel: string;
  packs: Record<string, number>;
  packSkus: PackSkus;
  inventoryApplied?: Record<string, number>;
  inventorySkus?: Record<string, string>;
  soldAt?: string;
};

export type ApplyRoundResult = {
  database: InventoryDatabase;
  inventoryApplied: Record<string, number>;
  inventorySkus: Record<string, string>;
  lineCosts: Record<string, { fifoCostCents: number; mapped: boolean }>;
  lastUnmapped: LastUnmapped[];
  shortages: ShortageEvent[];
};

export function applyRoundPacks(
  database: InventoryDatabase,
  input: ApplyRoundInput,
): ApplyRoundResult {
  const soldAt = input.soldAt || new Date().toISOString();
  let next = database;
  const inventoryApplied: Record<string, number> = {
    ...(input.inventoryApplied || {}),
  };
  const inventorySkus: Record<string, string> = {
    ...(input.inventorySkus || {}),
  };
  const lineCosts: Record<string, { fifoCostCents: number; mapped: boolean }> =
    {};
  const lastUnmapped: LastUnmapped[] = [];
  const shortages: ShortageEvent[] = [];

  for (const presetName of PRESET_COSTS) {
    const newQty = Math.max(0, Math.floor(Number(input.packs[presetName]) || 0));
    const mapped = (input.packSkus[presetName] || "").trim();
    const prevSku = (inventorySkus[presetName] || "").trim();
    const applied = Math.max(0, Math.floor(Number(inventoryApplied[presetName]) || 0));

    if (!mapped) {
      if (newQty > 0) {
        lastUnmapped.push({
          presetName,
          qty: newQty,
          streamId: input.streamId,
          roundId: input.roundId,
          at: soldAt,
        });
      }
      lineCosts[presetName] = { fifoCostCents: 0, mapped: false };
      continue;
    }

    const ctx = {
      streamId: input.streamId,
      streamName: input.streamName,
      roundId: input.roundId,
      breakLabel: input.breakLabel,
      presetName,
      soldAt,
    };

    if (prevSku && prevSku !== mapped && applied > 0) {
      const restored = restoreBreakUnits(
        next,
        prevSku,
        applied,
        input.roundId,
        presetName,
      );
      next = restored.database;
      inventoryApplied[presetName] = 0;
    }

    const already = Math.max(
      0,
      Math.floor(Number(inventoryApplied[presetName]) || 0),
    );
    const delta = newQty - already;

    if (delta > 0) {
      const consumed = consumeBreakUnits(next, mapped, delta, ctx);
      next = consumed.database;
      if (consumed.shortage) shortages.push(consumed.shortage);
    } else if (delta < 0) {
      const restored = restoreBreakUnits(
        next,
        mapped,
        -delta,
        input.roundId,
        presetName,
      );
      next = restored.database;
    }

    inventoryApplied[presetName] = newQty;
    inventorySkus[presetName] = mapped;
    lineCosts[presetName] = {
      fifoCostCents: fifoCostForLine(next, input.roundId, mapped, presetName),
      mapped: true,
    };
  }

  return {
    database: next,
    inventoryApplied,
    inventorySkus,
    lineCosts,
    lastUnmapped,
    shortages,
  };
}
