import { applyInitialChannelSplit, MAIN_BOOSTER_RESERVE, transferStock } from "./locations";
import { emptyDatabase, type InventoryDatabase } from "./types";
import { unitsOnHand } from "./stack";

function stocked(): InventoryDatabase {
  const createdAt = "2026-01-01T00:00:00.000Z";
  return {
    ...emptyDatabase(),
    products: [
      { barcode: "299185961606", name: "30th Celebrations Booster Pack", updatedAt: createdAt },
      { barcode: "296107561142", name: "30th Celebrations Classic Collection Pack", updatedAt: createdAt },
      { barcode: "297053075776", name: "Espeon ex 108 Promo 30th", updatedAt: createdAt },
      { barcode: "290372097153", name: "Pikachu ex 107 Promo 30th", updatedAt: createdAt },
      { barcode: "111", name: "Other pack", updatedAt: createdAt },
    ],
    lots: [
      { id: "b1", barcode: "299185961606", quantity: 2075, remaining: 2075, totalCostCents: 2075 * 700, createdAt },
      { id: "c1", barcode: "296107561142", quantity: 27, remaining: 27, totalCostCents: 2700, createdAt },
      { id: "e1", barcode: "297053075776", quantity: 55, remaining: 55, totalCostCents: 5500, createdAt },
      { id: "p1", barcode: "290372097153", quantity: 58, remaining: 58, totalCostCents: 5800, createdAt },
      { id: "o1", barcode: "111", quantity: 10, remaining: 10, totalCostCents: 1000, createdAt },
    ],
  };
}

const split = applyInitialChannelSplit(stocked(), "2026-12-30T00:00:00.000Z");
if (!split.locationsReady) throw new Error("expected locationsReady");
if (unitsOnHand(split.lots, "299185961606", "main") !== MAIN_BOOSTER_RESERVE) {
  throw new Error("main should keep 1500 boosters");
}
if (unitsOnHand(split.lots, "299185961606", "turbo-tcg") !== 575) {
  throw new Error("channel should get booster remainder");
}
if (unitsOnHand(split.lots, "296107561142", "turbo-tcg") !== 27) {
  throw new Error("classic collection should move to channel");
}
if (unitsOnHand(split.lots, "297053075776", "turbo-tcg") !== 55) {
  throw new Error("espeon should move to channel");
}
if (unitsOnHand(split.lots, "290372097153", "turbo-tcg") !== 58) {
  throw new Error("pikachu should move to channel");
}
if (unitsOnHand(split.lots, "111", "main") !== 10) {
  throw new Error("other stock should stay in main");
}
if (unitsOnHand(split.lots) !== 2075 + 27 + 55 + 58 + 10) {
  throw new Error("total units must stay the same");
}

const again = applyInitialChannelSplit(split);
if (again.moves.length !== split.moves.length) {
  throw new Error("split must be idempotent");
}

const strippedReady = applyInitialChannelSplit({
  ...split,
  locationsReady: false,
});
if (unitsOnHand(strippedReady.lots, "299185961606", "main") !== MAIN_BOOSTER_RESERVE) {
  throw new Error("missing locationsReady must not split twice");
}

const moved = transferStock(split, {
  barcode: "111",
  qty: 3,
  from: "main",
  to: "turbo-tcg",
  at: "2026-12-30T01:00:00.000Z",
  note: "test move",
});
if (unitsOnHand(moved.lots, "111", "main") !== 7) {
  throw new Error("transfer should leave 7 in main");
}
if (unitsOnHand(moved.lots, "111", "turbo-tcg") !== 3) {
  throw new Error("transfer should put 3 in channel");
}

const toAuctions = transferStock(moved, {
  barcode: "111",
  qty: 2,
  from: "main",
  to: "auctions",
  at: "2026-12-30T02:00:00.000Z",
  note: "test auctions move",
});
if (unitsOnHand(toAuctions.lots, "111", "main") !== 5) {
  throw new Error("auctions transfer should leave 5 in main");
}
if (unitsOnHand(toAuctions.lots, "111", "auctions") !== 2) {
  throw new Error("auctions transfer should put 2 in auctions");
}
if (unitsOnHand(toAuctions.lots, "111", "turbo-tcg") !== 3) {
  throw new Error("auctions transfer must not change turbo tcg");
}

console.log("locations split ok");
