/** Turn a stock name into a TCGPlayer search query. */
export function tcgSearchQuery(name: string) {
  const q = name
    .replace(/\(.*?\)/g, " ")
    .replace(/\b(brand\s+new|new\s+sealed|factory\s+sealed|sealed)\b/gi, " ")
    .replace(/\bpkc\b/gi, "Pokemon Center")
    .replace(/\betb\b/gi, "Elite Trainer Box")
    .replace(/\bbooster\s*box\b/gi, "Booster Box")
    .replace(/\bpokemon\s+trading\s+card\s+game\b/gi, " ")
    .replace(/\bpokemon\s+tcg\b/gi, " ")
    .replace(/\bpokémon\s+tcg\b/gi, " ")
    .replace(/\btrading\s+card\s+game\b/gi, " ")
    .replace(/\brandom\s+draw\b/gi, " ")
    .replace(/\b(blue|red|green|yellow|black|white)\s*$/gi, " ")
    .replace(/[^\w\s:+'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return q.slice(0, 100);
}

export function tcgImageUrl(productId: number | string) {
  return `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_200w.jpg`;
}

export function scoreTcgMatch(query: string, productName: string) {
  const q = query.toLowerCase();
  const n = productName.toLowerCase();
  let score = 0;

  if (n.includes("code card")) score -= 120;
  if (/\bcase\b/.test(n) && !/\bcase\b/.test(q)) score -= 60;
  if (/\bbundle\b/.test(n) && !/\bbundle\b/.test(q)) score -= 40;

  if (/\bpokemon center\b/.test(q) || /\bpkc\b/.test(q)) {
    if (n.includes("pokemon center")) score += 40;
  } else if (n.includes("pokemon center")) {
    score -= 15;
  }

  if (/\belite trainer box\b/.test(q) && /\belite trainer box\b/.test(n)) {
    score += 25;
  }

  const tokens = q.split(/\s+/).filter((t) => t.length > 1);
  for (const token of tokens) {
    if (n.includes(token)) score += 8;
  }

  if (n === q) score += 50;
  else if (n.startsWith(q) || q.startsWith(n)) score += 20;

  return score;
}
