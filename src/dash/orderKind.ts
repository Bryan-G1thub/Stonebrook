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

export function countsAsSpin(order: {
  status: string;
  amount: number;
  giveaway?: boolean;
}) {
  if (order.giveaway) return false;
  if (order.status !== "paid") return false;
  return order.amount > 0;
}
