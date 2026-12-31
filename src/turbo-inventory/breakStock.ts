import { barcodesMatch } from "./barcode";
import { breakPullLocation } from "./locations";
import { bottomLot, costOfNextUnit, lotLocation, unitsOnHand } from "./stack";
import type {
  InventoryDatabase,
  Lot,
  Sale,
  ShortageEvent,
  StockLocation,
} from "./types";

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

function shortageLotId(barcode: string, location?: StockLocation) {
  return location === "turbo-tcg"
    ? `shortage-turbo-tcg-${barcode}`
    : `shortage-${barcode}`;
}

function ensureShortageLot(
  lots: Lot[],
  barcode: string,
  createdAt: string,
  location?: StockLocation,
): { lots: Lot[]; lot: Lot } {
  const existing = lots.find(
    (lot) =>
      lot.barcode === barcode &&
      lot.shortage &&
      (location == null || lotLocation(lot) === location),
  );
  if (existing) return { lots, lot: existing };
  const lot: Lot = {
    id: shortageLotId(barcode, location),
    barcode,
    quantity: 0,
    remaining: 0,
    totalCostCents: 0,
    createdAt,
    shortage: true,
    ...(location ? { location } : {}),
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
  location?: StockLocation;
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
  const location = ctx.location;
  const onHandBefore = unitsOnHand(database.lots, barcode, location);
  let lots = database.lots.slice();
  let sales = database.sales.slice();
  let fifoCostCents = 0;
  let left = qtyWanted;
  const channel = location === "turbo-tcg" ? "Turbo TCG" : "Main";

  while (left > 0) {
    const lot = bottomLot(lots, barcode, location);
    if (lot) {
      const unitCostCents = costOfNextUnit(lot);
      fifoCostCents += unitCostCents;
      const sale: Sale = {
        id: newId(),
        barcode,
        lotId: lot.id,
        unitCostCents,
        stream: ctx.streamName,
        channel,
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

    const ensured = ensureShortageLot(lots, barcode, ctx.soldAt, location);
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
      channel,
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

  const onHandAfter = unitsOnHand(lots, barcode, location);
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

function matchingBreakSales(sales: Sale[], roundId: string, barcode: string) {
  return sales
    .filter(
      (sale) =>
        sale.kind === "break" &&
        sale.roundId === roundId &&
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
  location?: StockLocation,
): { database: InventoryDatabase; fifoCostCents: number } {
  const qtyWanted = Math.max(0, Math.floor(qty));
  const barcode = storedBarcode(database, barcodeRaw);
  void presetName;
  const newest = matchingBreakSales(database.sales, roundId, barcode);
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
    return unitsOnHand(lots, barcode, location) < 0;
  });
  const remainingSales = matchingBreakSales(sales, roundId, barcode);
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
  presetName?: string,
) {
  void presetName;
  return matchingBreakSales(database.sales, roundId, barcode).reduce(
    (sum, sale) => sum + sale.unitCostCents,
    0,
  );
}

export type BreakPull = {
  barcode: string;
  name: string;
  qty: number;
};

export type ApplyRoundInput = {
  streamId: string;
  streamName: string;
  roundId: string;
  breakLabel: string;
  pulls: BreakPull[];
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

function appliedQty(
  applied: Record<string, number> | undefined,
  skus: Record<string, string> | undefined,
  barcode: string,
  name: string,
) {
  if (applied && applied[barcode] != null) {
    return Math.max(0, Math.floor(Number(applied[barcode]) || 0));
  }
  if (applied && applied[name] != null) {
    return Math.max(0, Math.floor(Number(applied[name]) || 0));
  }
  if (skus && applied) {
    for (const [key, mapped] of Object.entries(skus)) {
      if (mapped === barcode && applied[key] != null) {
        return Math.max(0, Math.floor(Number(applied[key]) || 0));
      }
    }
  }
  return 0;
}

export function applyRoundPacks(
  database: InventoryDatabase,
  input: ApplyRoundInput,
): ApplyRoundResult {
  const soldAt = input.soldAt || new Date().toISOString();
  let next = database;
  const previousApplied: Record<string, number> = {
    ...(input.inventoryApplied || {}),
  };
  const previousSkus: Record<string, string> = {
    ...(input.inventorySkus || {}),
  };
  const inventoryApplied: Record<string, number> = {};
  const inventorySkus: Record<string, string> = {};
  const lineCosts: Record<string, { fifoCostCents: number; mapped: boolean }> =
    {};
  const lastUnmapped: LastUnmapped[] = [];
  const shortages: ShortageEvent[] = [];
  const seen = new Set<string>();
  const location = breakPullLocation(next);

  for (const pull of input.pulls) {
    const barcode = pull.barcode.trim();
    const name = pull.name.trim() || barcode;
    if (!barcode || seen.has(barcode)) continue;
    seen.add(barcode);
    const newQty = Math.max(0, Math.floor(Number(pull.qty) || 0));
    const recorded = appliedQty(previousApplied, previousSkus, barcode, name);
    const salesAlready = matchingBreakSales(
      next.sales,
      input.roundId,
      barcode,
    ).length;
    // Sales are the source of truth: leftover sales from earlier saves must
    // restore even when inventoryApplied already matches the streamer qty.
    const already = salesAlready;
    // #region agent log
    fetch("http://127.0.0.1:7272/ingest/fa613cc3-6161-43d2-aa4a-8a2dbaf5b5b1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": "568b64",
      },
      body: JSON.stringify({
        sessionId: "568b64",
        runId: "post-fix",
        hypothesisId: "A,B,C",
        location: "breakStock.ts:applyRoundPacks",
        message: "delta consume inputs",
        data: {
          roundId: input.roundId,
          barcode,
          name,
          newQty,
          recorded,
          salesAlready,
          already,
          delta: newQty - already,
          previousApplied,
          salesForRound: next.sales.filter(
            (sale) => sale.kind === "break" && sale.roundId === input.roundId,
          ).length,
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
    const ctx = {
      streamId: input.streamId,
      streamName: input.streamName,
      roundId: input.roundId,
      breakLabel: input.breakLabel,
      presetName: name,
      soldAt,
      location,
    };
    const delta = newQty - already;
    if (delta > 0) {
      const consumed = consumeBreakUnits(next, barcode, delta, ctx);
      next = consumed.database;
      if (consumed.shortage) shortages.push(consumed.shortage);
    } else if (delta < 0) {
      const restored = restoreBreakUnits(
        next,
        barcode,
        -delta,
        input.roundId,
        name,
        location,
      );
      next = restored.database;
    }
    inventoryApplied[barcode] = newQty;
    inventorySkus[barcode] = barcode;
    lineCosts[barcode] = {
      fifoCostCents: fifoCostForLine(next, input.roundId, barcode),
      mapped: true,
    };
    // #region agent log
    fetch("http://127.0.0.1:7272/ingest/fa613cc3-6161-43d2-aa4a-8a2dbaf5b5b1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": "568b64",
      },
      body: JSON.stringify({
        sessionId: "568b64",
        runId: "post-fix",
        hypothesisId: "B,C",
        location: "breakStock.ts:applyRoundPacks:after",
        message: "fifo cost after delta",
        data: {
          roundId: input.roundId,
          barcode,
          newQty,
          fifoCostCents: lineCosts[barcode].fifoCostCents,
          matchingSales: matchingBreakSales(next.sales, input.roundId, barcode).map(
            (sale) => ({
              barcode: sale.barcode,
              unitCostCents: sale.unitCostCents,
              presetName: sale.presetName ?? null,
            }),
          ),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
  }

  // Products removed from the break: restore whatever was already consumed.
  const restoredBarcodes = new Set<string>();
  for (const [key, applied] of Object.entries(previousApplied)) {
    const barcode = (previousSkus[key] || key).trim();
    if (!barcode || seen.has(barcode) || restoredBarcodes.has(barcode)) continue;
    restoredBarcodes.add(barcode);
    const qty = Math.max(
      Math.max(0, Math.floor(Number(applied) || 0)),
      matchingBreakSales(next.sales, input.roundId, barcode).length,
    );
    if (qty > 0) {
      const restored = restoreBreakUnits(
        next,
        barcode,
        qty,
        input.roundId,
        key,
        location,
      );
      next = restored.database;
    }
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
