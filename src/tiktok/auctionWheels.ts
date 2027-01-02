import { isGiveawayTitle } from "@/dash/orderKind";
import { formatMargin, money, r2 } from "@/dash/streamCalc";

export const AUCTION_FEE_PCT = 6;
export const GEM_PACK_COST = 1.1;

export type AuctionWheelOrder = {
  id: string;
  buyer: string;
  amount: number;
  status: string;
  created: number;
  productName: string | null;
};

export type AuctionWheel = {
  id: string;
  number: number;
  orders: AuctionWheelOrder[];
  prize: AuctionWheelOrder | null;
  gemCount: number;
  rev: number;
  gemCost: number;
  prizeCost: number;
  cost: number;
  fee: number;
  net: number;
  open: boolean;
};

export type AuctionWheelSummary = {
  wheels: AuctionWheel[];
  giveaways: AuctionWheelOrder[];
  rev: number;
  cost: number;
  fee: number;
  net: number;
  gemCount: number;
  completedWheels: number;
  completedSpins: number;
  averageSpins: number | null;
};

/** Completed wheels only: total gem-pack spins divided by wheels that finished. */
export function completedWheelSpinAverage(wheels: AuctionWheel[]) {
  const completed = wheels.filter((wheel) => !wheel.open);
  const spins = completed.reduce((sum, wheel) => sum + wheel.gemCount, 0);
  return {
    completedWheels: completed.length,
    completedSpins: spins,
    averageSpins:
      completed.length > 0 ? Math.round((spins / completed.length) * 10) / 10 : null,
  };
}

export function cleanAuctionTitle(name: string | null | undefined) {
  if (!name) return "";
  return name
    .replace(/\s+Default(?:\s+\S+)?$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isAuctionGiveaway(order: { productName?: string | null }) {
  return isGiveawayTitle(cleanAuctionTitle(order.productName));
}

export function isGemPackTitle(name: string | null | undefined) {
  return /gem\s*pack/i.test(cleanAuctionTitle(name));
}

/** Unique wheel slot from titles like ✨GEM PACK(CH)*✨. */
export function gemPackChar(name: string | null | undefined) {
  const cleaned = cleanAuctionTitle(name);
  const match = cleaned.match(/GEM PACK\s*\(\s*CH\s*\)\s*(.*)$/i);
  if (!match) return cleaned.toLowerCase();
  return match[1].replace(/[✨🌟⭐★☆💥]/g, "").trim();
}

function paidAmount(order: AuctionWheelOrder) {
  if (order.status !== "paid") return 0;
  return order.amount > 0 ? order.amount : 0;
}

function finishWheel(
  wheel: Omit<
    AuctionWheel,
    "rev" | "gemCost" | "prizeCost" | "cost" | "fee" | "net" | "gemCount"
  >,
  prizeCosts: Record<string, number>,
): AuctionWheel {
  const gemCount = wheel.orders.filter(
    (order) => isGemPackTitle(order.productName) && order.status === "paid",
  ).length;
  const rev = r2(wheel.orders.reduce((sum, order) => sum + paidAmount(order), 0));
  const gemCost = r2(gemCount * GEM_PACK_COST);
  const prizeCost = r2(Math.max(0, Number(prizeCosts[wheel.id]) || 0));
  const cost = r2(gemCost + prizeCost);
  const fee = r2((rev * AUCTION_FEE_PCT) / 100);
  const net = r2(rev - fee - cost);
  return {
    ...wheel,
    gemCount,
    rev,
    gemCost,
    prizeCost,
    cost,
    fee,
    net,
  };
}

export function splitAuctionWheels(
  orders: AuctionWheelOrder[],
  prizeCosts: Record<string, number> = {},
): AuctionWheelSummary {
  const chronological = [...orders].sort((a, b) => a.created - b.created);
  const giveaways: AuctionWheelOrder[] = [];
  const wheels: AuctionWheel[] = [];
  let currentOrders: AuctionWheelOrder[] = [];
  let seen = new Set<string>();
  let prizeOut = false;
  let prize: AuctionWheelOrder | null = null;

  const closeCurrent = () => {
    if (currentOrders.length === 0) return;
    const id = currentOrders[0].id;
    wheels.push(
      finishWheel(
        {
          id,
          number: wheels.length + 1,
          orders: currentOrders,
          prize,
          open: !prizeOut,
        },
        prizeCosts,
      ),
    );
    currentOrders = [];
    seen = new Set();
    prizeOut = false;
    prize = null;
  };

  for (const order of chronological) {
    const named = {
      ...order,
      productName: cleanAuctionTitle(order.productName) || order.productName,
    };
    if (isAuctionGiveaway(named)) {
      giveaways.push(named);
      continue;
    }

    if (isGemPackTitle(named.productName)) {
      const slot = gemPackChar(named.productName);
      if (currentOrders.length > 0 && (prizeOut || seen.has(slot))) {
        closeCurrent();
      }
      currentOrders.push(named);
      seen.add(slot);
      continue;
    }

    if (currentOrders.length > 0 && prizeOut) closeCurrent();
    currentOrders.push(named);
    prize = named;
    prizeOut = true;
  }
  closeCurrent();

  const summary = wheels.reduce(
    (acc, wheel) => {
      acc.rev += wheel.rev;
      acc.cost += wheel.cost;
      acc.fee += wheel.fee;
      acc.net += wheel.net;
      acc.gemCount += wheel.gemCount;
      return acc;
    },
    { rev: 0, cost: 0, fee: 0, net: 0, gemCount: 0 },
  );

  const average = completedWheelSpinAverage(wheels);
  return {
    wheels,
    giveaways,
    rev: r2(summary.rev),
    cost: r2(summary.cost),
    fee: r2(summary.fee),
    net: r2(summary.net),
    gemCount: summary.gemCount,
    completedWheels: average.completedWheels,
    completedSpins: average.completedSpins,
    averageSpins: average.averageSpins,
  };
}

export function splitAuctionWheelsForHost(
  orders: AuctionWheelOrder[],
  prizeCosts: Record<string, number>,
  belongs: (created: number) => boolean,
): AuctionWheelSummary {
  const full = splitAuctionWheels(orders, prizeCosts);
  const wheels = full.wheels
    .map((wheel) => {
      const kept = wheel.orders.filter((order) => belongs(order.created));
      const prizeKept =
        wheel.prize && belongs(wheel.prize.created) ? wheel.prize : null;
      if (kept.length === 0 && !prizeKept) return null;
      return finishWheel(
        {
          id: wheel.id,
          number: wheel.number,
          orders: kept,
          prize: prizeKept,
          open: wheel.open,
        },
        prizeKept ? prizeCosts : {},
      );
    })
    .filter((wheel): wheel is AuctionWheel => !!wheel);
  const giveaways = full.giveaways.filter((order) => belongs(order.created));
  const summary = wheels.reduce(
    (acc, wheel) => {
      acc.rev += wheel.rev;
      acc.cost += wheel.cost;
      acc.fee += wheel.fee;
      acc.net += wheel.net;
      acc.gemCount += wheel.gemCount;
      return acc;
    },
    { rev: 0, cost: 0, fee: 0, net: 0, gemCount: 0 },
  );
  const average = completedWheelSpinAverage(wheels);
  return {
    wheels,
    giveaways,
    rev: r2(summary.rev),
    cost: r2(summary.cost),
    fee: r2(summary.fee),
    net: r2(summary.net),
    gemCount: summary.gemCount,
    completedWheels: average.completedWheels,
    completedSpins: average.completedSpins,
    averageSpins: average.averageSpins,
  };
}

export function auctionMarginLabel(net: number, rev: number) {
  return formatMargin(net, rev);
}

export { money };
