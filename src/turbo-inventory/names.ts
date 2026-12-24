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
