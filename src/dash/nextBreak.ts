import { SPINS_PER_BREAK } from "./orderKind";
import { streamerCountLines } from "./streamParse";
import type {
  BreakStream,
  CostLine,
  NextBreakDraft,
  Round,
  RoundSummary,
} from "./streamTypes";

const PREFIX = "next-";

export function nextBreakId(breakNumber: number) {
  return `${PREFIX}${breakNumber}`;
}

export function parseNextBreakId(id: string) {
  if (!id.startsWith(PREFIX)) return null;
  const value = Number(id.slice(PREFIX.length));
  return Number.isInteger(value) && value > 0 ? value : null;
}

export function highestBreak<T extends Round>(rounds: T[]): T | null {
  let best: T | null = null;
  for (const round of rounds) {
    if (round.breakNumber == null) continue;
    if (!best || round.breakNumber > (best.breakNumber as number)) best = round;
  }
  return best;
}

/** The lineup a new break copies, matching how TikTok ingest creates breaks. */
export function lineupSource(rounds: Round[]): Round | null {
  const reversed = [...rounds].reverse();
  return (
    reversed.find((round) =>
      round.costs.some((line) => line.preset && line.barcode),
    ) ||
    reversed.find((round) => round.costs.some((line) => line.preset)) ||
    null
  );
}

export function samePack(
  a: { name: string; barcode?: string | null },
  b: { name: string; barcode?: string | null },
) {
  if (a.barcode && b.barcode) return a.barcode === b.barcode;
  return a.name === b.name;
}

export function draftQty(draft: NextBreakDraft | null | undefined, line: CostLine) {
  return draft?.packs.find((pack) => samePack(pack, line))?.qty ?? 0;
}

/** Upcoming break slot shown once the latest break is full. */
export function upcomingBreak(stream: BreakStream, rounds: RoundSummary[]) {
  if (stream.status !== "live") return null;
  const latest = highestBreak(rounds);
  if (!latest || latest.breakNumber == null) return null;
  const breakNumber = latest.breakNumber + 1;
  const draft =
    stream.nextBreak?.breakNumber === breakNumber ? stream.nextBreak : null;
  // Count pending/failed spins too, so one bad payment doesn't hide the slot.
  const spun = Math.max(latest.n, latest.orders.length);
  if (!draft && spun < SPINS_PER_BREAK) return null;
  const source = lineupSource(stream.rounds);
  const lines = source ? streamerCountLines(source.costs) : [];
  return { breakNumber, draft, lines };
}

export function draftFromPacks(
  breakNumber: number,
  lines: CostLine[],
  packs: Record<string, number>,
): NextBreakDraft {
  return {
    breakNumber,
    packs: lines.map((line) => ({
      name: line.name,
      barcode: line.barcode || null,
      qty: Math.max(0, Math.floor(Number(packs[line.id] ?? packs[line.name]) || 0)),
    })),
  };
}

export function packsForRound(draft: NextBreakDraft, round: Round) {
  const packs: Record<string, number> = {};
  for (const line of streamerCountLines(round.costs)) {
    packs[line.id] = draftQty(draft, line);
  }
  return packs;
}
