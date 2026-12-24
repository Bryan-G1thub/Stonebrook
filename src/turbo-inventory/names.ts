/** Ignore case and punctuation for pack/product name matching. */
export function normalizeProductName(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function namesExactMatch(a: string, b: string) {
  const left = normalizeProductName(a);
  const right = normalizeProductName(b);
  return Boolean(left) && left === right;
}

export function nameIncludesQuery(name: string, query: string) {
  const needle = normalizeProductName(query);
  if (!needle) return true;
  return normalizeProductName(name).includes(needle);
}

/** Loose search across name, UPC, and SKU. Tokens can match in any order. */
export function looseInventoryMatch(
  product: { name: string; barcode: string; sku?: string | null },
  query: string,
) {
  const raw = query.trim().toLowerCase();
  if (!raw) return true;
  const hay = `${product.name} ${product.barcode} ${product.sku || ""}`;
  const normalizedHay = normalizeProductName(hay);
  const needle = normalizeProductName(query);
  if (needle && normalizedHay.includes(needle)) return true;
  if (product.barcode.toLowerCase().includes(raw)) return true;
  if ((product.sku || "").toLowerCase().includes(raw)) return true;
  const tokens = needle.split(" ").filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => normalizedHay.includes(token));
}

export function namesSimilar(a: string, b: string) {
  const left = normalizeProductName(a);
  const right = normalizeProductName(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes(right) || right.includes(left)) return true;
  const aTokens = new Set(left.split(" "));
  const bTokens = right.split(" ");
  const overlap = bTokens.filter((token) => aTokens.has(token)).length;
  return overlap >= Math.min(2, bTokens.length) && overlap >= Math.min(2, aTokens.size);
}
