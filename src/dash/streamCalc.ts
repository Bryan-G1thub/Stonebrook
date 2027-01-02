import { countsAsSpin, isGiveawayOrder, isOtherOrder } from "./orderKind";
import { costLineTotal } from "./streamParse";
import type {
  BreakStream,
  CostLine,
  Round,
  RoundSummary,
  StreamOrder,
  StreamSummary,
  StreamTotals,
} from "./streamTypes";

export type PackCostLot = {
  qty: number;
  unit: number;
};

export type PackCostRow = {
  name: string;
  qty: number;
  cost: number;
  lots: PackCostLot[];
};

export function r2(n: number) {
  return Math.round(n * 100) / 100;
}

export function money(n: number) {
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `-$${abs}` : `$${abs}`;
}

/** Net profit as a percent of revenue. Null when there is no revenue yet. */
export function marginPct(net: number, rev: number) {
  if (!rev) return null;
  return r2((net / rev) * 100);
}

export function formatMargin(net: number, rev: number) {
  const pct = marginPct(net, rev);
  if (pct == null) return "—";
  return `${pct.toFixed(1)}%`;
}

function lineQty(line: CostLine) {
  if (line.preset || line.qty != null) {
    return Math.max(0, Number(line.qty) || 0);
  }
  return 0;
}

function unitsFromLine(line: CostLine, packPrices?: Record<string, number>) {
  const qty = lineQty(line);
  if (qty <= 0) return [];
  if (line.fifoUnitCosts && line.fifoUnitCosts.length === qty) {
    return line.fifoUnitCosts.map((cents) => Math.max(0, Math.round(cents)));
  }
  const totalCents = Math.round(costLineTotal(line, packPrices) * 100);
  const base = Math.floor(totalCents / qty);
  let remainder = totalCents - base * qty;
  return Array.from({ length: qty }, () => {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    return base + extra;
  });
}

function groupUnitCosts(unitCents: number[]): PackCostLot[] {
  const lots: PackCostLot[] = [];
  for (const cents of unitCents) {
    const unit = r2(cents / 100);
    const last = lots[lots.length - 1];
    if (last && last.unit === unit) {
      last.qty += 1;
      continue;
    }
    lots.push({ qty: 1, unit });
  }
  return lots;
}

export function formatPackCostLots(lots: PackCostLot[]) {
  return lots
    .map((lot) => `${lot.qty} @ ${money(lot.unit)}`)
    .join(" · ");
}

/** Stream-wide packs / promos / other costs that actually ran. */
export function streamPackCosts(stream: BreakStream): PackCostRow[] {
  const map = new Map<string, { qty: number; cost: number; units: number[] }>();
  for (const round of stream.rounds) {
    for (const line of round.costs || []) {
      const cost = costLineTotal(line, stream.packPrices);
      const qty = lineQty(line);
      if (cost <= 0 && qty <= 0) continue;
      const name = line.name.trim() || "Cost";
      const prev = map.get(name) || { qty: 0, cost: 0, units: [] };
      prev.qty += qty;
      prev.cost += cost;
      prev.units.push(...unitsFromLine(line, stream.packPrices));
      map.set(name, prev);
    }
  }
  return [...map.entries()]
    .map(([name, row]) => ({
      name,
      qty: row.qty,
      cost: r2(row.cost),
      lots: groupUnitCosts(row.units),
    }))
    .sort(
      (a, b) =>
        b.qty - a.qty || b.cost - a.cost || a.name.localeCompare(b.name),
    );
}

export function roundCost(
  round: Round,
  packPrices?: Record<string, number>,
) {
  // Cost is only pack/promo lines (streamer qty × stream $/each) + other costs.
  // Legacy packs × ppp is ignored so old per-round pack counts don't ghost P/L.
  return r2(
    (round.costs || []).reduce(
      (sum, line) => sum + costLineTotal(line, packPrices),
      0,
    ),
  );
}

export function summarizeStream(stream: BreakStream): StreamSummary {
  const rounds: RoundSummary[] = stream.rounds.map((round) => ({
    ...round,
    cost: roundCost(round, stream.packPrices),
    rev: 0,
    pending: 0,
    fail: 0,
    fee: 0,
    net: 0,
    n: 0,
    zeroN: 0,
    orders: [],
    giveaways: [],
    otherOrders: [],
  }));
  const byId = Object.fromEntries(rounds.map((round) => [round.id, round]));
  const all: StreamOrder[] = [
    ...Object.values(stream.orders),
    ...stream.manual.map((order) => ({ ...order, manual: true })),
  ].sort((a, b) => a.created - b.created);

  for (const order of all) {
    const round = byId[order.roundId] || rounds[rounds.length - 1];
    if (!round) continue;

    if (isGiveawayOrder(order)) {
      round.giveaways.push(order);
      continue;
    }

    if (isOtherOrder(order)) {
      round.otherOrders.push(order);
      continue;
    }

    round.orders.push(order);

    if (order.status === "paid" && order.amount <= 0) {
      round.zeroN += 1;
      continue;
    }

    if (countsAsSpin(order)) {
      round.rev += order.amount;
      round.n += 1;
    } else if (order.status === "pending") {
      round.pending += order.amount;
    } else if (order.status === "failed") {
      round.fail += order.amount;
    }
  }

  const totals: StreamTotals = {
    cost: 0,
    rev: 0,
    fee: 0,
    net: 0,
    pending: 0,
    fail: 0,
  };

  for (const round of rounds) {
    round.rev = r2(round.rev);
    round.pending = r2(round.pending);
    round.fail = r2(round.fail);
    round.fee = r2((round.rev * (stream.feePct || 0)) / 100);
    round.net = r2(round.rev - round.fee - round.cost);
    totals.cost += round.cost;
    totals.rev += round.rev;
    totals.fee += round.fee;
    totals.net += round.net;
    totals.pending += round.pending;
    totals.fail += round.fail;
  }

  for (const key of Object.keys(totals) as (keyof StreamTotals)[]) {
    totals[key] = r2(totals[key]);
  }

  return {
    id: stream.id,
    name: stream.name,
    start: stream.start,
    end: stream.end,
    feePct: stream.feePct,
    status: stream.status,
    deletedAt: stream.deletedAt,
    totals,
    rounds,
  };
}
