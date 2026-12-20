export type CostLine = {
  id: string;
  name: string;
  amount: number;
  preset?: boolean;
};

export type Round = {
  id: string;
  name: string;
  start: number;
  packs: number;
  ppp: number;
  costs: CostLine[];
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
  rounds: Round[];
  orders: Record<string, StreamOrder>;
  manual: StreamOrder[];
};

export type RoundSummary = Round & {
  cost: number;
  rev: number;
  pending: number;
  fail: number;
  fee: number;
  net: number;
  n: number;
  orders: StreamOrder[];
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

export const PRESET_COSTS = [
  "Classic Collection Pack",
  "Pikachu Day Promo",
  "Pikachu Night Promo",
  "Espeon Promo",
  "Umbreon Promo",
] as const;
