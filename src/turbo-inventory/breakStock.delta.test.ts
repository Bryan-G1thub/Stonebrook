import { applyRoundPacks } from "./breakStock";
import { emptyDatabase, type InventoryDatabase } from "./types";
import { unitsOnHand } from "./stack";

const BARCODE = "290000000001";
const PRESET = "30th Celebration Pack";

function stocked(onHand: number, unitCents = 700): InventoryDatabase {
  return {
    ...emptyDatabase(),
    products: [
      {
        barcode: BARCODE,
        name: PRESET,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    lots: [
      {
        id: "lot-1",
        barcode: BARCODE,
        quantity: onHand,
        remaining: onHand,
        totalCostCents: onHand * unitCents,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
}

function save(
  db: InventoryDatabase,
  qty: number,
  applied?: Record<string, number>,
  skus?: Record<string, string>,
) {
  return applyRoundPacks(db, {
    streamId: "s1",
    streamName: "Friday 5PM",
    roundId: "r1",
    breakLabel: "#302",
    pulls: [{ barcode: BARCODE, name: PRESET, qty }],
    inventoryApplied: applied,
    inventorySkus: skus,
    soldAt: new Date().toISOString(),
  });
}

const start = stocked(25);
if (unitsOnHand(start.lots, BARCODE) !== 25) {
  throw new Error("expected 25 on hand");
}

const after20 = save(start, 20);
if (unitsOnHand(after20.database.lots, BARCODE) !== 5) {
  throw new Error(
    `save 20 expected 5 left, got ${unitsOnHand(after20.database.lots, BARCODE)}`,
  );
}

const after30 = save(
  after20.database,
  30,
  after20.inventoryApplied,
  after20.inventorySkus,
);
const left30 = unitsOnHand(after30.database.lots, BARCODE);
if (left30 !== -5) {
  throw new Error(`save 30 expected -5, got ${left30}`);
}
if (!after30.shortages.some((event) => event.qtyShort === 5)) {
  throw new Error("expected shortage of 5");
}

const missingSales = save(
  { ...after30.database, sales: [] },
  30,
  after30.inventoryApplied,
  after30.inventorySkus,
);
if (unitsOnHand(missingSales.database.lots, BARCODE) !== -5) {
  throw new Error(
    `missing sales must not pull again, got ${unitsOnHand(missingSales.database.lots, BARCODE)}`,
  );
}

const after30Again = save(
  after30.database,
  30,
  after30.inventoryApplied,
  after30.inventorySkus,
);
if (unitsOnHand(after30Again.database.lots, BARCODE) !== -5) {
  throw new Error("saving 30 again must not consume more");
}
if (after30Again.database.sales.length !== after30.database.sales.length) {
  throw new Error("saving 30 again created extra sales");
}

const afterBack20 = save(
  after30Again.database,
  20,
  after30Again.inventoryApplied,
  after30Again.inventorySkus,
);
if (unitsOnHand(afterBack20.database.lots, BARCODE) !== 5) {
  throw new Error(
    `correct to 20 expected 5 left, got ${unitsOnHand(afterBack20.database.lots, BARCODE)}`,
  );
}

const legacy = save(afterBack20.database, 20, { [PRESET]: 20 }, { [PRESET]: BARCODE });
if (unitsOnHand(legacy.database.lots, BARCODE) !== 5) {
  throw new Error("legacy name-keyed applied qty must not consume again");
}

const removed = applyRoundPacks(legacy.database, {
  streamId: "s1",
  streamName: "Friday 5PM",
  roundId: "r1",
  breakLabel: "#302",
  pulls: [],
  inventoryApplied: legacy.inventoryApplied,
  inventorySkus: legacy.inventorySkus,
  soldAt: new Date().toISOString(),
});
if (unitsOnHand(removed.database.lots, BARCODE) !== 25) {
  throw new Error(
    `removing product expected 25 back, got ${unitsOnHand(removed.database.lots, BARCODE)}`,
  );
}

console.log("delta rule ok: 25 → 20=5 → 30=-5 → 30=-5 → 20=5");
