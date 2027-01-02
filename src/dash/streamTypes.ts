export type CostLine = {
  id: string;
  name: string;
  /** Dollar total used in P/L (qty × unitPrice for pack lines). */
  amount: number;
  /** Pack / promo count (streamer enters this). */
  qty?: number;
  /** Dollars each (legacy packPrices). */
  unitPrice?: number;
  preset?: boolean;
  /** Inventory UPC/SKU this line pulls from. Hidden from the streamer. */
  barcode?: string;
  /** Break pack cost came from inventory FIFO, not a typed unit price. */
  fifo?: boolean;
  fifoCostCents?: number;
  /** FIFO unit costs in cents, oldest consumed unit first. */
  fifoUnitCosts?: number[];
};

export type Round = {
  id: string;
  name: string;
  start: number;
  packs: number;
  ppp: number;
  costs: CostLine[];
  /** Parsed from TikTok listing titles like CHARACTER BREAK #333. */
  breakNumber?: number | null;
  /** First TikTok product_id seen for this break number. */
  productId?: string | null;
  /** Same # used again (new listing / reused number) — needs a human look. */
  duplicate?: boolean;
  duplicateNote?: string | null;
  /** Qty already consumed from inventory for each preset line. */
  inventoryApplied?: Record<string, number>;
  /** Barcode that was consumed for each preset line. */
  inventorySkus?: Record<string, string>;
};

export type OrderStatus = "paid" | "pending" | "failed";

export type OrderParts = {
  sale: number;
  lines: { label: string; amount: number; flag: boolean }[];
  flag: boolean;
};

export type StreamOrder = {
  id: string;
  buyer: string;
  amount: number;
  status: OrderStatus;
  created: number;
  roundId: string;
  manual?: boolean;
  raw_status?: string;
  parts?: OrderParts;
  breakNumber?: number | null;
  productName?: string | null;
  productId?: string | null;
  /** Order landed on a break # that was already used with a different listing. */
  duplicate?: boolean;
  /** Giveaway / DO NOT BUY listing — side tally only. */
  giveaway?: boolean;
};

/** Packs entered ahead of time for a break that has no orders yet. */
export type NextBreakDraft = {
  breakNumber: number;
  packs: { name: string; barcode: string | null; qty: number }[];
};

export type BreakStream = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  feePct: number;
  status: "live" | "ended";
  /** Soft-delete timestamp; null/undefined = active. */
  deletedAt: number | null;
  /**
   * Universal $/each for preset packs — team sets once; every break's
   * streamer qty × these prices drives cost.
   */
  packPrices: Record<string, number>;
  rounds: Round[];
  orders: Record<string, StreamOrder>;
  manual: StreamOrder[];
  /** When the stream doc was created (start may be backdated). */
  createdAt?: number | null;
  /** Last pack save, which keeps the idle timer going. */
  activeAt?: number | null;
  /** Restarts the idle timer (set on catch up). */
  idleFrom?: number | null;
  /** Ended by the idle timer. */
  autoEnded?: boolean;
  nextBreak?: NextBreakDraft | null;
  hostShifts?: import("./streamHosts").HostShift[];
};

export type RoundSummary = Round & {
  cost: number;
  rev: number;
  pending: number;
  fail: number;
  fee: number;
  net: number;
  /** Paid spins with amount &gt; 0 (not giveaways, not other orders, not $0). */
  n: number;
  /** $0 paid lines shown as failed/zero, not counted in n. */
  zeroN: number;
  orders: StreamOrder[];
  giveaways: StreamOrder[];
  /** Shop / non-break listings parked on this break by time. */
  otherOrders: StreamOrder[];
};

export type StreamTotals = {
  cost: number;
  rev: number;
  fee: number;
  net: number;
  pending: number;
  fail: number;
};

export type StreamSummary = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  feePct: number;
  status: "live" | "ended";
  deletedAt: number | null;
  totals: StreamTotals;
  rounds: RoundSummary[];
};

/** Pack / promo lines the streamer counts per break. */
export const PRESET_COSTS = [
  "30th Celebration Pack",
  "Classic Collection Pack",
  "Espeon Promo",
  "Umbreon Promo",
  "Pikachu Day Promo",
  "Pikachu Night Promo",
] as const;

export type PresetCostName = (typeof PRESET_COSTS)[number];
