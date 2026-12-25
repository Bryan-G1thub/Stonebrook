import { parseBreakNumber } from "./breakNumber";

/** Free / promo listings that should not sit in the main break order list. */
export function isGiveawayTitle(text: string) {
  const t = text.toLowerCase();
  return (
    t.includes("giveaway") ||
    t.includes("do not buy") ||
    t.includes("don't buy") ||
    t.includes("donotbuy")
  );
}

export const SPINS_PER_BREAK = 52;

type OrderKindFields = {
  giveaway?: boolean;
  manual?: boolean;
  productName?: string | null;
  breakNumber?: number | null;
};

export function isGiveawayOrder(order: OrderKindFields) {
  if (order.giveaway) return true;
  return isGiveawayTitle(order.productName || "");
}

export function orderBreakNumber(order: OrderKindFields) {
  if (order.breakNumber != null) return order.breakNumber;
  return parseBreakNumber(order.productName || "");
}

/**
 * Shop / non-break TikTok listings (no # in the title). Parked on the
 * current break by time, but they are not spins.
 */
export function isOtherOrder(order: OrderKindFields) {
  if (order.manual) return false;
  if (isGiveawayOrder(order)) return false;
  const name = (order.productName || "").trim();
  if (!name) return false;
  return orderBreakNumber(order) == null;
}

export function isSideTallyOrder(order: OrderKindFields) {
  return isGiveawayOrder(order) || isOtherOrder(order);
}

export function countsAsSpin(order: {
  status: string;
  amount: number;
  giveaway?: boolean;
  manual?: boolean;
  productName?: string | null;
  breakNumber?: number | null;
}) {
  if (isSideTallyOrder(order)) return false;
  if (order.status !== "paid") return false;
  return order.amount > 0;
}
