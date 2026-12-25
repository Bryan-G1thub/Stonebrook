import { countsAsSpin, isGiveawayOrder, isOtherOrder } from "./orderKind";
import { costLineTotal } from "./streamParse";
import type {
  BreakStream,
  Round,
  RoundSummary,
  StreamOrder,
  StreamSummary,
  StreamTotals,
} from "./streamTypes";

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
