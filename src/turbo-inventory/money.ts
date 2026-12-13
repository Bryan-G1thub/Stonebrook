export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.trim().replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;

  const [whole, frac = ""] = cleaned.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > 100_000_000) return null;
  return cents;
}

export function formatCents(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function parseQuantity(input: string): number | null {
  if (!/^\d+$/.test(input.trim())) return null;
  const quantity = Number(input);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) return null;
  return quantity;
}
