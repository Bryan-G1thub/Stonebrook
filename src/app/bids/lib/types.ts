export type OutputPreset = {
  id: string;
  name: string;
  unitCost: number;
  createdAt: string;
};

/** One auction win — its own timestamp, cost, and sale price. */
export type OutputLine = {
  id: string;
  presetId: string;
  name: string;
  unitCost: number;
  salePrice: number;
  addedAt: string;
};

export type SurpriseSet = {
  id: string;
  createdAt: string;
  completedAt: string | null;
  startingBid: number;
  /** Current bid for the next item out (defaults to startingBid). */
  currentBid: number;
  /** @deprecated Prefer outputLines. */
  output?: number;
  /** @deprecated Prefer currentBid. */
  salePrice?: number;
  outputLines: OutputLine[];
  /** Manual override; when null, cost is derived from output lines. */
  totalCost: number | null;
  prizeCost: number | null;
};

export const DEFAULT_STARTING_BID = 12;
/** TikTok takes 6%; keep rate on incoming bids. */
export const TIKTOK_KEEP_RATE = 0.94;

type LegacyOutputLine = OutputLine & {
  quantity?: number;
  updatedAt?: string;
};

export function normalizeOutputLines(
  lines: LegacyOutputLine[] | undefined,
  fallbackSalePrice: number,
): OutputLine[] {
  if (!lines?.length) return [];

  const normalized: OutputLine[] = [];
  for (const line of lines) {
    if (line.salePrice != null && line.quantity == null) {
      normalized.push({
        id: line.id,
        presetId: line.presetId,
        name: line.name,
        unitCost: line.unitCost,
        salePrice: line.salePrice,
        addedAt: line.addedAt,
      });
      continue;
    }

    // Expand legacy quantity rows into individual line items.
    const qty = Math.max(1, line.quantity ?? 1);
    for (let i = 0; i < qty; i++) {
      normalized.push({
        id: i === 0 ? line.id : `${line.id}-${i}`,
        presetId: line.presetId,
        name: line.name,
        unitCost: line.unitCost,
        salePrice: line.salePrice ?? fallbackSalePrice,
        addedAt: line.updatedAt ?? line.addedAt,
      });
    }
  }
  return normalized;
}

export function normalizeSet(raw: SurpriseSet): SurpriseSet {
  const startingBid = raw.startingBid;
  const currentBid = raw.currentBid ?? raw.salePrice ?? startingBid;
  return {
    ...raw,
    currentBid,
    outputLines: normalizeOutputLines(raw.outputLines, currentBid),
  };
}

export function outputCount(set: SurpriseSet): number {
  if (set.outputLines?.length) return set.outputLines.length;
  return set.output ?? 0;
}

export function outputCost(set: SurpriseSet): number {
  if (!set.outputLines?.length) return 0;
  return set.outputLines.reduce((sum, line) => sum + line.unitCost, 0);
}

export function outputRevenue(set: SurpriseSet): number {
  if (!set.outputLines?.length) return 0;
  return set.outputLines.reduce((sum, line) => sum + line.salePrice, 0);
}

/** Revenue after TikTok's 6% fee. */
export function outputRevenueAfterFees(set: SurpriseSet): number {
  return outputRevenue(set) * TIKTOK_KEEP_RATE;
}

export type ItemTally = {
  name: string;
  count: number;
  cost: number;
  revenue: number;
};

export function tallyByItem(set: SurpriseSet): ItemTally[] {
  const map = new Map<string, ItemTally>();
  for (const line of set.outputLines ?? []) {
    const existing = map.get(line.name);
    if (existing) {
      existing.count += 1;
      existing.cost += line.unitCost;
      existing.revenue += line.salePrice;
    } else {
      map.set(line.name, {
        name: line.name,
        count: 1,
        cost: line.unitCost,
        revenue: line.salePrice,
      });
    }
  }
  return [...map.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
}

export function effectiveTotalCost(set: SurpriseSet): number {
  if (set.totalCost != null) return set.totalCost;
  return outputCost(set);
}

export function netForSet(set: SurpriseSet): number | null {
  const hasLines = (set.outputLines?.length ?? 0) > 0;
  const hasManual = set.totalCost != null || set.prizeCost != null;
  if (!hasLines && !hasManual) return null;
  return (
    outputRevenueAfterFees(set) - effectiveTotalCost(set) - (set.prizeCost ?? 0)
  );
}
