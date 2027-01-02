import { splitAuctionWheels, type AuctionWheelOrder } from "@/tiktok/auctionWheels";

export type AuctionCalStream = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  status: "live" | "ended";
  orders: number;
  rev: number;
  cost: number;
  fee: number;
  net: number;
  wheels: number;
  spins: number;
  completedWheels: number;
  completedSpins: number;
  averageSpins: number | null;
};

function parseOrders(raw: unknown): AuctionWheelOrder[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AuctionWheelOrder =>
        !!item &&
        typeof item === "object" &&
        typeof (item as AuctionWheelOrder).id === "string",
    );
  } catch {
    return [];
  }
}

function parsePrizeCosts(raw: unknown): Record<string, number> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const costs: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const amount = Number(value);
      if (id && Number.isFinite(amount) && amount >= 0) costs[id] = amount;
    }
    return costs;
  } catch {
    return {};
  }
}

export function summarizeAuctionStream(stream: {
  id: string;
  name?: string;
  start: number;
  end: number | null;
  status: "live" | "ended";
  orders: AuctionWheelOrder[];
  prizeCosts: Record<string, number>;
}): AuctionCalStream {
  const wheels = splitAuctionWheels(stream.orders, stream.prizeCosts);
  return {
    id: stream.id,
    name: stream.name || "Turbo TCG Auctions",
    start: stream.start,
    end: stream.end,
    status: stream.status,
    orders: stream.orders.length,
    rev: wheels.rev,
    cost: wheels.cost,
    fee: wheels.fee,
    net: wheels.net,
    wheels: wheels.wheels.length,
    spins: wheels.gemCount,
    completedWheels: wheels.completedWheels,
    completedSpins: wheels.completedSpins,
    averageSpins: wheels.averageSpins,
  };
}

export function summarizeAuctionCal(
  id: string,
  data: Record<string, unknown> | undefined,
): AuctionCalStream {
  const start = typeof data?.start === "number" ? data.start : Date.now();
  return summarizeAuctionStream({
    id,
    name: typeof data?.name === "string" ? data.name : "Turbo TCG Auctions",
    start,
    end: typeof data?.end === "number" ? data.end : null,
    status: data?.status === "live" ? "live" : "ended",
    orders: parseOrders(data?.ordersJson),
    prizeCosts: parsePrizeCosts(data?.prizeCostsJson),
  });
}

function dayKey(start: number) {
  const date = new Date(start);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Last-resort calendar rows from the client-readable Auctions order board. */
export function auctionCalFromBoard(
  orders: AuctionWheelOrder[],
  lastPollAt: number | null,
): AuctionCalStream[] {
  const groups = new Map<string, AuctionWheelOrder[]>();
  for (const order of orders) {
    if (!order.created) continue;
    const key = dayKey(order.created);
    const list = groups.get(key) || [];
    list.push(order);
    groups.set(key, list);
  }
  const today = dayKey(Date.now());
  const recentlyPolled =
    typeof lastPollAt === "number" && Date.now() - lastPollAt < 10 * 60 * 1000;
  return [...groups.entries()]
    .map(([key, dayOrders]) => {
      const start = Math.min(...dayOrders.map((order) => order.created));
      const last = Math.max(...dayOrders.map((order) => order.created));
      const live = recentlyPolled && key === today;
      return summarizeAuctionStream({
        id: `board-${key}`,
        name: "Turbo TCG Auctions",
        start,
        end: live ? null : last,
        status: live ? "live" : "ended",
        orders: dayOrders,
        prizeCosts: {},
      });
    })
    .sort((a, b) => b.start - a.start);
}

export function parseAuctionCalJson(raw: unknown): AuctionCalStream[] | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (item): item is AuctionCalStream =>
        !!item &&
        typeof item === "object" &&
        typeof (item as AuctionCalStream).id === "string" &&
        typeof (item as AuctionCalStream).start === "number",
    );
  } catch {
    return null;
  }
}
