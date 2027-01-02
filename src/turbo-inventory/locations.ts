import { bottomLot, costOfNextUnit, unitsOnHand } from "./stack";
import type {
  InventoryDatabase,
  InventoryMove,
  Lot,
  StockLocation,
} from "./types";

export const MAIN: StockLocation = "main";
export const TURBO_TCG: StockLocation = "turbo-tcg";
export const AUCTIONS: StockLocation = "auctions";
export const STOCK_LOCATIONS: StockLocation[] = [MAIN, TURBO_TCG, AUCTIONS];
export const MAIN_BOOSTER_RESERVE = 1500;

export function isStockLocation(value: unknown): value is StockLocation {
  return value === MAIN || value === TURBO_TCG || value === AUCTIONS;
}

export const BOOSTER_BARCODE = "299185961606";
export const CLASSIC_BARCODE = "296107561142";
export const ESPEON_BARCODE = "297053075776";
export const PIKACHU_BARCODE = "290372097153";

export function locationLabel(location: StockLocation) {
  if (location === "turbo-tcg") return "Turbo TCG";
  if (location === "auctions") return "Auctions";
  return "Main";
}

export function otherLocations(location: StockLocation): StockLocation[] {
  return STOCK_LOCATIONS.filter((entry) => entry !== location);
}

export function otherLocation(location: StockLocation): StockLocation {
  return otherLocations(location)[0] ?? MAIN;
}

export function breakPullLocation(
  database: InventoryDatabase,
): StockLocation | undefined {
  return database.locationsReady ? TURBO_TCG : undefined;
}

export function sellLocations(
  view: "all" | "main" | "turbo-tcg" | "auctions",
  locationsReady?: boolean,
): StockLocation[] | undefined {
  if (!locationsReady) return undefined;
  if (view === "main") return [MAIN];
  if (view === "turbo-tcg") return [TURBO_TCG];
  if (view === "auctions") return [AUCTIONS];
  return [TURBO_TCG, MAIN, AUCTIONS];
}

export function addStockLocation(
  view: "all" | "main" | "turbo-tcg" | "auctions",
): StockLocation {
  if (view === "turbo-tcg") return TURBO_TCG;
  if (view === "auctions") return AUCTIONS;
  return MAIN;
}

function newId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function productName(database: InventoryDatabase, barcode: string) {
  return (
    database.products.find((product) => product.barcode === barcode)?.name ||
    barcode
  );
}

export function stampLotLocations(
  database: InventoryDatabase,
): InventoryDatabase {
  let changed = false;
  const lots = database.lots.map((lot) => {
    if (isStockLocation(lot.location)) return lot;
    changed = true;
    return { ...lot, location: MAIN };
  });
  return changed ? { ...database, lots } : database;
}

function peelUnits(
  lots: Lot[],
  barcode: string,
  qty: number,
  from: StockLocation,
  to: StockLocation,
  at: string,
): { lots: Lot[]; moved: number } | null {
  let left = qty;
  let next = lots.slice();
  while (left > 0) {
    const lot = bottomLot(next, barcode, from);
    if (!lot) break;
    const take = Math.min(left, lot.remaining);
    let cost = 0;
    let fake = { ...lot };
    for (let i = 0; i < take; i += 1) {
      cost += costOfNextUnit(fake);
      fake = { ...fake, remaining: fake.remaining - 1 };
    }
    next = next.map((entry) =>
      entry.id === lot.id
        ? { ...entry, remaining: entry.remaining - take, location: from }
        : entry,
    );
    const dest: Lot = {
      id: newId(),
      barcode,
      quantity: take,
      remaining: take,
      totalCostCents: cost,
      createdAt: lot.createdAt,
      location: to,
    };
    next = [...next, dest];
    left -= take;
  }
  if (left === qty) return null;
  void at;
  return { lots: next, moved: qty - left };
}

export function transferStock(
  database: InventoryDatabase,
  input: {
    barcode: string;
    qty: number;
    from: StockLocation;
    to: StockLocation;
    at?: string;
    note?: string;
  },
): InventoryDatabase {
  const qtyWanted = Math.max(0, Math.floor(input.qty));
  if (
    qtyWanted <= 0 ||
    input.from === input.to ||
    !isStockLocation(input.from) ||
    !isStockLocation(input.to)
  ) {
    return database;
  }

  const stamped = stampLotLocations(database);
  const available = Math.max(
    0,
    unitsOnHand(stamped.lots, input.barcode, input.from),
  );
  const qty = Math.min(qtyWanted, available);
  if (qty <= 0) return stamped;

  const at = input.at || new Date().toISOString();
  const peeled = peelUnits(
    stamped.lots,
    input.barcode,
    qty,
    input.from,
    input.to,
    at,
  );
  if (!peeled) return stamped;

  const move: InventoryMove = {
    id: newId(),
    barcode: input.barcode,
    name: productName(stamped, input.barcode),
    qty: peeled.moved,
    from: input.from,
    to: input.to,
    at,
    ...(input.note ? { note: input.note } : {}),
  };

  return {
    ...stamped,
    lots: peeled.lots,
    moves: [move, ...(stamped.moves || [])],
  };
}

function barcodesMatching(
  database: InventoryDatabase,
  known: string,
  match: (name: string, barcode: string) => boolean,
) {
  const codes = new Set<string>();
  if (
    database.products.some((product) => product.barcode === known) ||
    database.lots.some((lot) => lot.barcode === known)
  ) {
    codes.add(known);
  }
  for (const product of database.products) {
    if (match(product.name, product.barcode)) codes.add(product.barcode);
  }
  for (const lot of database.lots) {
    if (match(productName(database, lot.barcode), lot.barcode)) {
      codes.add(lot.barcode);
    }
  }
  return [...codes];
}

function isBooster(name: string, barcode: string) {
  return (
    barcode === BOOSTER_BARCODE ||
    /30th celebrations booster pack/i.test(name)
  );
}

function isClassic(name: string, barcode: string) {
  return (
    barcode === CLASSIC_BARCODE ||
    (/classic collection/i.test(name) && /pack/i.test(name))
  );
}

function isEspeonPromo(name: string, barcode: string) {
  return (
    barcode === ESPEON_BARCODE ||
    (/espeon/i.test(name) && /30th/i.test(name))
  );
}

function isPikachuPromo(name: string, barcode: string) {
  return (
    barcode === PIKACHU_BARCODE ||
    (/pikachu/i.test(name) && /30th/i.test(name) && /promo/i.test(name))
  );
}

function moveAllToChannel(
  database: InventoryDatabase,
  barcodes: string[],
  at: string,
  note: string,
) {
  let next = database;
  for (const barcode of barcodes) {
    const qty = Math.max(0, unitsOnHand(next.lots, barcode, MAIN));
    if (qty <= 0) continue;
    next = transferStock(next, {
      barcode,
      qty,
      from: MAIN,
      to: TURBO_TCG,
      at,
      note,
    });
  }
  return next;
}

/** One-time split: stamp Main, then move the requested 30th stock to Turbo TCG. */
export function applyInitialChannelSplit(
  database: InventoryDatabase,
  at = new Date().toISOString(),
): InventoryDatabase {
  const stamped = stampLotLocations({
    ...database,
    moves: database.moves || [],
  });
  const alreadySplit =
    Boolean(database.locationsReady) ||
    stamped.lots.some((lot) => lot.location === "turbo-tcg") ||
    stamped.moves.some((move) => (move.note || "").startsWith("Opening split"));
  if (alreadySplit) {
    return { ...stamped, locationsReady: true };
  }

  let next = stamped;

  next = moveAllToChannel(
    next,
    barcodesMatching(next, ESPEON_BARCODE, isEspeonPromo),
    at,
    "Opening split · Espeon 30th promo to Turbo TCG",
  );
  next = moveAllToChannel(
    next,
    barcodesMatching(next, PIKACHU_BARCODE, isPikachuPromo),
    at,
    "Opening split · Pikachu 30th promo to Turbo TCG",
  );
  next = moveAllToChannel(
    next,
    barcodesMatching(next, CLASSIC_BARCODE, isClassic),
    at,
    "Opening split · Classic Collection packs to Turbo TCG",
  );

  for (const barcode of barcodesMatching(next, BOOSTER_BARCODE, isBooster)) {
    const onHand = Math.max(0, unitsOnHand(next.lots, barcode, MAIN));
    const remainder = Math.max(0, onHand - MAIN_BOOSTER_RESERVE);
    if (remainder <= 0) continue;
    next = transferStock(next, {
      barcode,
      qty: remainder,
      from: MAIN,
      to: TURBO_TCG,
      at,
      note: `Opening split · keep ${MAIN_BOOSTER_RESERVE} 30th packs in Main`,
    });
  }

  return { ...next, locationsReady: true };
}
