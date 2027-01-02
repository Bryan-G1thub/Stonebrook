import { FieldValue } from "firebase-admin/firestore";
import { breakLabel } from "@/dash/breakNumber";
import {
  draftFromPacks,
  draftQty,
  highestBreak,
  lineupSource,
  nextBreakId,
  packsForRound,
  parseNextBreakId,
  upcomingBreak,
} from "@/dash/nextBreak";
import { SPINS_PER_BREAK } from "@/dash/orderKind";
import { normalizePackSkus } from "@/dash/packSkuMap";
import { summarizeStream } from "@/dash/streamCalc";
import { packedOrdersJson, packedRoundsJson } from "@/dash/streamPack";
import {
  ensurePresetCostLines,
  newId,
  parseStream,
  streamerCountLines,
} from "@/dash/streamParse";
import { type BreakStream, type CostLine } from "@/dash/streamTypes";
import { turboWorkspaceId } from "@/dash/workspace";
import { parseDatabase } from "@/turbo-inventory/parse";
import {
  adminStockRef,
  readAdminInventory,
  writeAdminInventory,
} from "@/turbo-inventory/stockAdmin";
import { adminConfigured, adminDb } from "./admin";
import { applyBreakPacks } from "./breakPacks";
import { currentHostShift, streamForHost } from "@/dash/streamHosts";
import { listStreamHosts } from "./streamHostsAdmin";
import { findLiveStream, getStreamById, listRecentStreams } from "./store";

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
export function toStreamerView(stream: BreakStream, hostId?: string | null) {
  const source = hostId ? streamForHost(stream, hostId) : stream;
  const summary = summarizeStream(source);
  const breaks = summary.rounds
    .slice()
    .sort((a, b) => (b.breakNumber || 0) - (a.breakNumber || 0))
    .map((round) => {
      const packs = streamerCountLines(round.costs).map((line) => ({
        key: packKey(line),
        name: line.name,
        qty: Math.max(0, Number(line.qty) || 0),
        barcode: line.barcode || "",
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
        upcoming: false,
      };
    });
  const ripped = rippedFromBreaks(breaks);
  const numbered = summary.rounds.filter((round) => round.breakNumber != null);
  const running = numbered.length > 0 ? numbered : summary.rounds;
  const latest = highestBreak(running);
  const viewingCurrent =
    !hostId || currentHostShift(stream.hostShifts || [])?.hostId === hostId;
  const liveBreakId =
    stream.status === "live" && viewingCurrent && latest ? latest.id : null;
  const breakCount = breaks.filter((round) => round.breakNumber != null).length;
  const next = viewingCurrent
    ? upcomingBreak(stream, summarizeStream(stream).rounds)
    : null;
  if (next) {
    breaks.push({
      id: nextBreakId(next.breakNumber),
      label: breakLabel(next.breakNumber),
      breakNumber: next.breakNumber,
      sales: 0,
      spins: 0,
      packs: next.lines.map((line) => ({
        key: packKey(line),
        name: line.name,
        qty: draftQty(next.draft, line),
        barcode: line.barcode || "",
      })),
      duplicate: false,
      duplicateNote: null,
      upcoming: true,
    });
  }
  breaks.sort((a, b) => {
    if (liveBreakId) {
      if (a.id === liveBreakId) return -1;
      if (b.id === liveBreakId) return 1;
    }
    if (Boolean(a.upcoming) !== Boolean(b.upcoming)) {
      return a.upcoming ? -1 : 1;
    }
    return (b.breakNumber || 0) - (a.breakNumber || 0);
  });
  return {
    streamId: stream.id,
    liveBreakId,
    name: stream.name,
    status: stream.status,
    start: stream.start,
    end: stream.end,
    salesTotal: summary.totals.rev,
    spinsTotal: breaks.reduce((sum, round) => sum + round.spins, 0),
    breakCount,
    packsRipped: ripped.reduce((sum, pack) => sum + pack.qty, 0),
    ripped,
    spinsPerBreak: SPINS_PER_BREAK,
    breaks,
    hostShifts: stream.hostShifts || [],
    currentHostId: currentHostShift(stream.hostShifts || [])?.hostId || null,
    currentHostName: currentHostShift(stream.hostShifts || [])?.name || null,
    viewHostId: hostId || null,
  };
}

export async function getLiveStreamerView() {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) return null;
  return toStreamerView(stream);
}

export async function getStreamerHub(hostId?: string | null) {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const now = Date.now();
  const weekStart = startOfNyWeek(now);
  const [live, recent, hosts] = await Promise.all([
    findLiveStream(),
    listRecentStreams(40),
    listStreamHosts(),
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
    stream: live ? toStreamerView(live, hostId) : null,
    hosts,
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

async function resolveStreamerStream(
  roundId: string,
  streamId?: string | null,
) {
  if (streamId?.trim()) {
    const stream = await getStreamById(streamId);
    if (!stream) throw new Error("Stream not found");
    return stream;
  }

  const live = await findLiveStream();
  if (
    live &&
    (parseNextBreakId(roundId) != null ||
      live.rounds.some((round) => round.id === roundId))
  ) {
    return live;
  }

  const recent = await listRecentStreams(40);
  const match = recent.find((stream) =>
    stream.rounds.some((round) => round.id === roundId),
  );
  if (match) return match;
  if (!live) throw new Error("No live stream");
  throw new Error("Break not found");
}

export async function setLiveBreakPacks(
  roundId: string,
  packs: Record<string, number>,
  streamId?: string | null,
) {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await resolveStreamerStream(roundId, streamId);

  const db = adminDb();
  const workspaceId = turboWorkspaceId();
  const streamRef = db.doc(`workspaces/${workspaceId}/streams/${stream.id}`);
  const metaRef = db.doc(`workspaces/${workspaceId}`);

  const nextStream = await db.runTransaction(async (tx) => {
    const [streamSnap, inventory, metaSnap] = await Promise.all([
      tx.get(streamRef),
      readAdminInventory(tx),
      tx.get(metaRef),
    ]);
    if (!streamSnap.exists) throw new Error("Stream not found");

    const live = parseStream(
      streamSnap.id,
      streamSnap.data() as Record<string, unknown>,
    );
    if (live.deletedAt) {
      throw new Error("Stream not found");
    }
    if (live.status !== "live" && parseNextBreakId(roundId) != null) {
      throw new Error("Break not found");
    }

    const activeAt = Date.now();
    let nextBreak = live.nextBreak ?? null;
    let round = live.rounds.find((entry) => entry.id === roundId);
    let counts = packs;

    const upcoming = parseNextBreakId(roundId);
    if (!round && upcoming != null) {
      const source =
        live.rounds.find((entry) => entry.costs.some((line) => line.id in packs)) ||
        lineupSource(live.rounds);
      const draft = draftFromPacks(
        upcoming,
        source ? streamerCountLines(source.costs) : [],
        packs,
      );
      round = live.rounds.find((entry) => entry.breakNumber === upcoming);
      if (round) {
        // The break got its first order while packs were being entered.
        counts = packsForRound(draft, round);
      } else {
        const latest = highestBreak(live.rounds)?.breakNumber;
        if (latest == null || upcoming !== latest + 1) {
          throw new Error("Break not found");
        }
        tx.set(
          streamRef,
          {
            ordersJson: packedOrdersJson(live.orders),
            roundsJson: packedRoundsJson(live.rounds),
            orders: FieldValue.delete(),
            rounds: FieldValue.delete(),
            nextBreak: draft,
            activeAt,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        return { ...live, nextBreak: draft, activeAt };
      }
    }
    if (!round) throw new Error("Break not found");
    if (live.status === "live" && nextBreak && nextBreak.breakNumber === round.breakNumber) {
      nextBreak = null;
    }

    const applied = applyBreakPacks(
      live,
      round,
      counts,
      inventory.database,
      normalizePackSkus(metaSnap.data()?.packSkus),
    );
    const rounds = live.rounds.map((entry) =>
      entry.id === applied.round.id ? applied.round : entry,
    );

    writeAdminInventory(tx, applied.database, inventory.salesChunks);
    tx.set(
      streamRef,
      {
        ordersJson: packedOrdersJson(live.orders),
        roundsJson: packedRoundsJson(rounds),
        orders: FieldValue.delete(),
        rounds: FieldValue.delete(),
        ...(live.status === "live" ? { nextBreak, activeAt } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    tx.set(
      metaRef,
      {
        lastUnmapped: applied.lastUnmapped,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return { ...live, rounds, nextBreak, activeAt };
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
      ordersJson: packedOrdersJson(stream.orders),
      roundsJson: packedRoundsJson(rounds),
      orders: FieldValue.delete(),
      rounds: FieldValue.delete(),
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

/** Product names only — no stock counts or costs. */
export async function listStreamerProducts() {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const snap = await adminStockRef().get();
  const database = parseDatabase(snap.data());
  return database.products
    .map((product) => ({
      barcode: product.barcode,
      name: product.name,
      sku: product.sku || "",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function setLiveBreakProduct(input: {
  roundId: string;
  barcode?: string;
  costId?: string;
  action: "add" | "remove";
  streamId?: string | null;
}) {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await resolveStreamerStream(input.roundId, input.streamId);
  if (parseNextBreakId(input.roundId) != null) {
    throw new Error("Add packs after this break starts");
  }

  const db = adminDb();
  const workspaceId = turboWorkspaceId();
  const streamRef = db.doc(`workspaces/${workspaceId}/streams/${stream.id}`);
  const metaRef = db.doc(`workspaces/${workspaceId}`);

  const nextStream = await db.runTransaction(async (tx) => {
    const [streamSnap, inventorySnap, metaSnap] = await Promise.all([
      tx.get(streamRef),
      readAdminInventory(tx),
      tx.get(metaRef),
    ]);
    if (!streamSnap.exists) throw new Error("Stream not found");
    const live = parseStream(
      streamSnap.id,
      streamSnap.data() as Record<string, unknown>,
    );
    if (live.deletedAt) {
      throw new Error("Stream not found");
    }
    const round = live.rounds.find((entry) => entry.id === input.roundId);
    if (!round) throw new Error("Break not found");

    const inventory = inventorySnap.database;
    const packSkus = normalizePackSkus(metaSnap.data()?.packSkus);
    let working = round;
    let database = inventory;

    const zeroLegacy = () => {
      if (working.costs.some((line) => line.preset && line.barcode)) return;
      const counts: Record<string, number> = {};
      for (const line of streamerCountLines(working.costs)) counts[line.id] = 0;
      const applied = applyBreakPacks(live, working, counts, database, packSkus);
      working = applied.round;
      database = applied.database;
    };

    if (input.action === "add") {
      const barcode = (input.barcode || "").trim();
      const product = database.products.find((item) => item.barcode === barcode);
      if (!product) throw new Error("Product not found");
      if (working.costs.some((line) => line.barcode === product.barcode)) {
        return live;
      }
      zeroLegacy();
      const kept = working.costs.filter(
        (line) => !(line.preset && !line.barcode),
      );
      working = {
        ...working,
        costs: [
          ...kept,
          {
            id: newId(),
            name: product.name,
            barcode: product.barcode,
            amount: 0,
            qty: 0,
            unitPrice: 0,
            preset: true,
            fifo: true,
            fifoCostCents: 0,
          },
        ],
      };
    } else {
      const costId = (input.costId || "").trim();
      const line = working.costs.find(
        (item) => item.id === costId && item.preset,
      );
      if (!line) throw new Error("Pack not found");
      const counts: Record<string, number> = {};
      for (const item of streamerCountLines(working.costs)) {
        counts[item.id] = item.id === costId ? 0 : Math.max(0, Number(item.qty) || 0);
      }
      const applied = applyBreakPacks(
        live,
        working,
        counts,
        database,
        packSkus,
      );
      working = {
        ...applied.round,
        costs: applied.round.costs.filter((item) => item.id !== costId),
      };
      database = applied.database;
    }

    const rounds = live.rounds.map((entry) =>
      entry.id === working.id ? working : entry,
    );
    if (database !== inventory) {
      writeAdminInventory(tx, database, inventorySnap.salesChunks);
    }
    tx.set(
      streamRef,
      {
        ordersJson: packedOrdersJson(live.orders),
        roundsJson: packedRoundsJson(rounds),
        orders: FieldValue.delete(),
        rounds: FieldValue.delete(),
        activeAt: Date.now(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { ...live, rounds };
  });

  return toStreamerView(nextStream);
}