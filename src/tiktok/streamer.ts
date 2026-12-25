import { FieldValue } from "firebase-admin/firestore";
import { breakLabel } from "@/dash/breakNumber";
import { SPINS_PER_BREAK } from "@/dash/orderKind";
import { normalizePackSkus } from "@/dash/packSkuMap";
import { summarizeStream } from "@/dash/streamCalc";
import {
  ensurePresetCostLines,
  newId,
  parseStream,
  streamerCountLines,
} from "@/dash/streamParse";
import { type BreakStream, type CostLine } from "@/dash/streamTypes";
import { turboWorkspaceId } from "@/dash/workspace";
import { applyRoundPacks, type BreakPull } from "@/turbo-inventory/breakStock";
import { inventoryPayload, parseDatabase } from "@/turbo-inventory/parse";
import { adminConfigured, adminDb } from "./admin";
import { findLiveStream, listRecentStreams } from "./store";

export function streamerKeyOk(key: string | null | undefined) {
  const expected = process.env.STREAMER_KEY?.trim();
  if (!expected || !key) return false;
  return key === expected;
}

export function streamerKeyConfigured() {
  return Boolean(process.env.STREAMER_KEY?.trim());
}

function packKey(line: CostLine) {
  return line.id;
}

function stampLegacyBarcodes(costs: CostLine[], packSkus: Record<string, string>) {
  return costs.map((line) => {
    if (!line.preset || line.barcode) return line;
    const mapped = (packSkus[line.name] || "").trim();
    return mapped ? { ...line, barcode: mapped } : line;
  });
}

const STREAMER_TZ = "America/New_York";
const PAST_STREAM_LIMIT = 12;

function nyParts(ms: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: STREAMER_TZ,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value || "";
  return {
    weekday: read("weekday"),
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
  };
}

function nyMidnightUtc(year: number, month: number, day: number) {
  const utcGuess = Date.UTC(year, month - 1, day, 5, 0, 0);
  const shown = nyParts(utcGuess);
  const shownAsUtc = Date.UTC(shown.year, shown.month - 1, shown.day, 5, 0, 0);
  return utcGuess - (shownAsUtc - utcGuess);
}

function startOfNyWeek(now = Date.now()) {
  const today = nyParts(now);
  const weekdayIndex = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    today.weekday,
  );
  const daysFromMonday = weekdayIndex === 0 ? 6 : Math.max(0, weekdayIndex - 1);
  const monday = new Date(Date.UTC(today.year, today.month - 1, today.day));
  monday.setUTCDate(monday.getUTCDate() - daysFromMonday);
  return nyMidnightUtc(
    monday.getUTCFullYear(),
    monday.getUTCMonth() + 1,
    monday.getUTCDate(),
  );
}

function streamStartsInWeek(stream: BreakStream, weekStart: number, now: number) {
  return stream.start >= weekStart && stream.start <= now;
}

function rippedFromBreaks(
  breaks: { packs: { name: string; qty: number }[] }[],
) {
  const totals = new Map<string, number>();
  for (const round of breaks) {
    for (const pack of round.packs) {
      if (pack.qty <= 0) continue;
      totals.set(pack.name, (totals.get(pack.name) || 0) + pack.qty);
    }
  }
  return [...totals.entries()]
    .map(([name, qty]) => ({ name, qty }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

function mergeRipped(
  rows: { name: string; qty: number }[][],
) {
  return rippedFromBreaks(
    rows.map((packs) => ({ packs })),
  );
}

/** Public streamer hub payload — sales + pack counts only. */
export function toStreamerView(stream: BreakStream) {
  const summary = summarizeStream(stream);
  const breaks = summary.rounds
    .slice()
    .sort((a, b) => (a.breakNumber || 0) - (b.breakNumber || 0))
    .map((round) => {
      const packs = streamerCountLines(round.costs).map((line) => ({
        key: packKey(line),
        name: line.name,
        qty: Math.max(0, Number(line.qty) || 0),
      }));
      return {
        id: round.id,
        label:
          round.breakNumber != null
            ? breakLabel(round.breakNumber)
            : round.name,
        breakNumber: round.breakNumber ?? null,
        sales: round.rev,
        spins: round.n,
        packs,
        duplicate: !!round.duplicate,
        duplicateNote: round.duplicateNote || null,
      };
    });
  const ripped = rippedFromBreaks(breaks);
  return {
    streamId: stream.id,
    name: stream.name,
    status: stream.status,
    start: stream.start,
    end: stream.end,
    salesTotal: summary.totals.rev,
    spinsTotal: breaks.reduce((sum, round) => sum + round.spins, 0),
    breakCount: breaks.filter((round) => round.breakNumber != null).length,
    packsRipped: ripped.reduce((sum, pack) => sum + pack.qty, 0),
    ripped,
    spinsPerBreak: SPINS_PER_BREAK,
    breaks,
  };
}

export async function getLiveStreamerView() {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) return null;
  return toStreamerView(stream);
}

export async function getStreamerHub() {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const now = Date.now();
  const weekStart = startOfNyWeek(now);
  const [live, recent] = await Promise.all([
    findLiveStream(),
    listRecentStreams(40),
  ]);
  const weekStreams = recent.filter((stream) =>
    streamStartsInWeek(stream, weekStart, now),
  );
  if (live && !weekStreams.some((stream) => stream.id === live.id)) {
    weekStreams.push(live);
  }

  let sales = 0;
  let breaks = 0;
  let spins = 0;
  const weekViews = weekStreams.map((stream) => toStreamerView(stream));
  for (const view of weekViews) {
    sales += view.salesTotal;
    breaks += view.breakCount;
    spins += view.spinsTotal;
  }
  const ripped = mergeRipped(weekViews.map((view) => view.ripped));

  const past = recent
    .filter((stream) => stream.status !== "live")
    .slice(0, PAST_STREAM_LIMIT)
    .map((stream) => toStreamerView(stream));

  return {
    live: Boolean(live),
    stream: live ? toStreamerView(live) : null,
    week: {
      start: weekStart,
      sales: Math.round(sales * 100) / 100,
      streams: weekStreams.length,
      breaks,
      spins,
      packsRipped: ripped.reduce((sum, pack) => sum + pack.qty, 0),
      ripped,
    },
    past,
  };
}

export async function setLiveBreakPacks(
  roundId: string,
  packs: Record<string, number>,
) {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) throw new Error("No live stream");

  const db = adminDb();
  const workspaceId = turboWorkspaceId();
  const streamRef = db.doc(`workspaces/${workspaceId}/streams/${stream.id}`);
  const stockRef = db.doc(`workspaces/${workspaceId}/inventory/stock`);
  const metaRef = db.doc(`workspaces/${workspaceId}`);

  const nextStream = await db.runTransaction(async (tx) => {
    const [streamSnap, stockSnap, metaSnap] = await Promise.all([
      tx.get(streamRef),
      tx.get(stockRef),
      tx.get(metaRef),
    ]);
    if (!streamSnap.exists) throw new Error("No live stream");

    const live = parseStream(
      streamSnap.id,
      streamSnap.data() as Record<string, unknown>,
    );
    if (live.status !== "live" || live.deletedAt) {
      throw new Error("No live stream");
    }

    const inventory = parseDatabase(stockSnap.data());
    const packSkus = normalizePackSkus(metaSnap.data()?.packSkus);
    const round = live.rounds.find((entry) => entry.id === roundId);
    if (!round) throw new Error("Break not found");
    // #region agent log
    fetch("http://127.0.0.1:7272/ingest/fa613cc3-6161-43d2-aa4a-8a2dbaf5b5b1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": "568b64",
      },
      body: JSON.stringify({
        sessionId: "568b64",
        hypothesisId: "A,E",
        location: "streamer.ts:setLiveBreakPacks",
        message: "save read round applied state",
        data: {
          roundId,
          breakNumber: round.breakNumber ?? null,
          inventoryApplied: round.inventoryApplied ?? null,
          inventorySkus: round.inventorySkus ?? null,
          packs,
          costQty: (round.costs || [])
            .filter((line) => line.preset)
            .map((line) => ({
              name: line.name,
              qty: line.qty ?? 0,
              barcode: line.barcode ?? null,
              amount: line.amount,
            })),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion

    const stamped = stampLegacyBarcodes(
      ensurePresetCostLines(round.costs),
      packSkus,
    );
    const countLines = streamerCountLines(stamped);
    const pulls: BreakPull[] = [];
    const lastUnmapped: {
      presetName: string;
      qty: number;
      streamId: string;
      roundId: string;
      at: string;
    }[] = [];
    const soldAt = new Date().toISOString();

    for (const line of countLines) {
      const key = packKey(line);
      const qty = Math.max(
        0,
        Math.floor(
          Number(packs[key] ?? packs[line.barcode || ""] ?? packs[line.name] ?? line.qty) ||
            0,
        ),
      );
      if (line.barcode) {
        pulls.push({ barcode: line.barcode, name: line.name, qty });
      } else if (qty > 0) {
        lastUnmapped.push({
          presetName: line.name,
          qty,
          streamId: live.id,
          roundId,
          at: soldAt,
        });
      }
    }

    const label =
      round.breakNumber != null ? breakLabel(round.breakNumber) : round.name;
    const applied = applyRoundPacks(inventory, {
      streamId: live.id,
      streamName: live.name,
      roundId,
      breakLabel: label,
      pulls,
      inventoryApplied: round.inventoryApplied,
      inventorySkus: round.inventorySkus,
      soldAt,
    });

    const rounds = live.rounds.map((entry) => {
      if (entry.id !== roundId) return entry;
      let costs = stampLegacyBarcodes(
        ensurePresetCostLines(entry.costs),
        packSkus,
      );
      costs = costs.filter(
        (line) => !(line.name === "Break cost" && !line.preset),
      );
      costs = costs.map((line) => {
        if (!line.preset) return line;
        const key = packKey(line);
        const qty = Math.max(
          0,
          Math.floor(
            Number(
              packs[key] ?? packs[line.barcode || ""] ?? packs[line.name] ?? line.qty,
            ) || 0,
          ),
        );
        const cost = line.barcode
          ? applied.lineCosts[line.barcode]
          : undefined;
        if (cost?.mapped) {
          return {
            ...line,
            qty,
            unitPrice: 0,
            fifo: true,
            fifoCostCents: cost.fifoCostCents,
            amount: Math.round(cost.fifoCostCents) / 100,
          };
        }
        return {
          ...line,
          qty,
          fifo: false,
          amount: line.amount,
        };
      });
      return {
        ...entry,
        costs,
        inventoryApplied: applied.inventoryApplied,
        inventorySkus: applied.inventorySkus,
      };
    });

    tx.set(
      stockRef,
      {
        ...inventoryPayload(applied.database),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    tx.set(
      streamRef,
      {
        rounds,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    tx.set(
      metaRef,
      {
        lastUnmapped: [...applied.lastUnmapped, ...lastUnmapped],
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return { ...live, rounds };
  });

  return toStreamerView(nextStream);
}

/** @deprecated use setLiveBreakPacks */
export async function setLiveBreakCost(roundId: string, amount: number) {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) throw new Error("No live stream");
  const safe = Math.max(0, Number(amount) || 0);
  const rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    const costs = ensurePresetCostLines(round.costs);
    const existing = costs.find(
      (line) => line.name === "Break cost" && !line.preset,
    );
    if (existing) {
      return {
        ...round,
        costs: costs.map((line) =>
          line.id === existing.id ? { ...line, amount: safe } : line,
        ),
      };
    }
    return {
      ...round,
      costs: [
        ...costs,
        { id: newId(), name: "Break cost", amount: safe, preset: false },
      ],
    };
  });

  const ref = adminDb().doc(
    `workspaces/${turboWorkspaceId()}/streams/${stream.id}`,
  );
  await ref.set(
    {
      rounds,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return toStreamerView({ ...stream, rounds });
}

export function parseLiveStreamDoc(
  id: string,
  data: Record<string, unknown>,
) {
  return parseStream(id, data);
}