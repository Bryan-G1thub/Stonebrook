import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { inventoryDb } from "@/turbo-inventory/firebase";
import { summarizeStream } from "./streamCalc";
import { formatStreamTitle } from "./streamLabel";
import type { BreakStream, Round, StreamSummary } from "./streamTypes";
import { turboWorkspaceId } from "./workspace";
import {
  applyPackPricesToCosts,
  copyCostLines,
  emptyPackPrices,
  ensureRoundOne,
  isInventoryLine,
  newId,
  normalizePackPrices,
  parseStream,
} from "./streamParse";
import { packedOrdersJson, packedRoundsJson } from "./streamPack";
import { PRESET_COSTS } from "./streamTypes";
import { normalizePackSkus } from "./packSkuMap";
import { restoreBreakUnits } from "@/turbo-inventory/breakStock";
import { applyBreakPacks } from "@/tiktok/breakPacks";
import { inventoryPayload, parseDatabase } from "@/turbo-inventory/parse";
import {
  cacheDatabaseLocally,
  sharedStockRef,
  transactDatabase,
} from "@/turbo-inventory/storage";

export { parseStream } from "./streamParse";
export type { BreakStream, StreamSummary } from "./streamTypes";

/** Soft-deleted streams stay recoverable for this long, then are purged. */
export const STREAM_TRASH_MS = 7 * 24 * 60 * 60 * 1000;

export function trashDaysLeft(deletedAt: number) {
  return Math.max(
    0,
    Math.ceil((deletedAt + STREAM_TRASH_MS - Date.now()) / (24 * 60 * 60 * 1000)),
  );
}

function isTrashed(stream: { deletedAt: number | null }) {
  return typeof stream.deletedAt === "number" && stream.deletedAt > 0;
}

function workspaceId() {
  return turboWorkspaceId();
}

function streamsCol() {
  return collection(inventoryDb(), "workspaces", workspaceId(), "streams");
}

function streamRef(streamId: string) {
  return doc(streamsCol(), streamId);
}

function metaDoc() {
  return doc(inventoryDb(), "workspaces", workspaceId());
}

export type TikTokUiStatus = {
  connected: boolean;
  shopName: string | null;
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
  orderCount: number | null;
};

export type TikTokChannelUiStatus = {
  connected: boolean;
  shopName: string | null;
};

function readTikTokChannel(value: unknown): TikTokChannelUiStatus {
  const data = (value || {}) as Record<string, unknown>;
  return {
    connected: data.connected === true,
    shopName: typeof data.shopName === "string" ? data.shopName : null,
  };
}

export type TikTok2BoardSale = {
  id: string;
  buyer: string;
  amount: number;
  status: string;
  created: number;
  productName: string | null;
};

export type TikTok2Board = {
  orders: TikTok2BoardSale[];
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
};

export function watchTikTok2Board(
  onData: (board: TikTok2Board) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    metaDoc(),
    (snap) => {
      const raw = (snap.data()?.tiktok2Board || {}) as Record<string, unknown>;
      let orders: TikTok2BoardSale[] = [];
      if (typeof raw.ordersJson === "string" && raw.ordersJson) {
        try {
          const parsed = JSON.parse(raw.ordersJson) as unknown;
          if (Array.isArray(parsed)) {
            orders = parsed.filter(
              (item): item is TikTok2BoardSale =>
                !!item &&
                typeof item === "object" &&
                typeof (item as TikTok2BoardSale).id === "string",
            );
          }
        } catch {
          orders = [];
        }
      }
      onData({
        orders,
        lastPollAt: typeof raw.lastPollAt === "number" ? raw.lastPollAt : null,
        lastPollOk: typeof raw.lastPollOk === "boolean" ? raw.lastPollOk : null,
        lastPollMsg:
          typeof raw.lastPollMsg === "string" ? raw.lastPollMsg : "idle",
      });
    },
    (error) => onError?.(error),
  );
}

export function watchTikTokStatus(
  onData: (status: TikTokUiStatus) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return watchTikTokChannels((channels) => onData(channels.tiktok), onError);
}

export function watchTikTokChannels(
  onData: (status: {
    tiktok: TikTokUiStatus;
    tiktok2: TikTokChannelUiStatus;
  }) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    metaDoc(),
    (snap) => {
      const tiktok = (snap.data()?.tiktok || {}) as Record<string, unknown>;
      onData({
        tiktok: {
          connected: tiktok.connected === true,
          shopName: typeof tiktok.shopName === "string" ? tiktok.shopName : null,
          lastPollAt:
            typeof tiktok.lastPollAt === "number" ? tiktok.lastPollAt : null,
          lastPollOk:
            typeof tiktok.lastPollOk === "boolean" ? tiktok.lastPollOk : null,
          lastPollMsg:
            typeof tiktok.lastPollMsg === "string" ? tiktok.lastPollMsg : "idle",
          orderCount:
            typeof tiktok.orderCount === "number" ? tiktok.orderCount : null,
        },
        tiktok2: readTikTokChannel(snap.data()?.tiktok2),
      });
    },
    (error) => onError?.(error),
  );
}

function liveOverlayDoc() {
  return doc(inventoryDb(), "workspaces", workspaceId(), "public", "live");
}

export type LiveOverlay = {
  live: boolean;
  streamId: string | null;
  name: string;
  net: number;
  roundName: string;
  roundNet: number;
};

async function publishOverlay(stream: BreakStream | null) {
  if (!stream || stream.status !== "live") {
    await setDoc(liveOverlayDoc(), {
      live: false,
      streamId: null,
      name: "",
      net: 0,
      roundName: "",
      roundNet: 0,
      updatedAt: serverTimestamp(),
    });
    return;
  }
  const summary = summarizeStream(stream);
  const last = summary.rounds[summary.rounds.length - 1];
  await setDoc(liveOverlayDoc(), {
    live: true,
    streamId: stream.id,
    name: stream.name,
    net: summary.totals.net,
    roundName: last?.name ?? "Round",
    roundNet: last?.net ?? 0,
    updatedAt: serverTimestamp(),
  });
}

export function watchLiveOverlay(
  onData: (overlay: LiveOverlay | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    liveOverlayDoc(),
    (snap) => {
      if (!snap.exists()) {
        onData({
          live: false,
          streamId: null,
          name: "",
          net: 0,
          roundName: "",
          roundNet: 0,
        });
        return;
      }
      const data = snap.data();
      onData({
        live: data.live === true,
        streamId: typeof data.streamId === "string" ? data.streamId : null,
        name: typeof data.name === "string" ? data.name : "",
        net: typeof data.net === "number" ? data.net : 0,
        roundName: typeof data.roundName === "string" ? data.roundName : "ROUND",
        roundNet: typeof data.roundNet === "number" ? data.roundNet : 0,
      });
    },
    (error) => onError?.(error),
  );
}

export function overlayUrl(origin?: string) {
  const base = origin || (typeof window !== "undefined" ? window.location.origin : "");
  const key = process.env.NEXT_PUBLIC_OVERLAY_KEY;
  const path = `${base}/overlay`;
  return key ? `${path}?key=${encodeURIComponent(key)}` : path;
}

export function overlayKeyOk(key: string | null) {
  const expected = process.env.NEXT_PUBLIC_OVERLAY_KEY;
  if (!expected) return true;
  return key === expected;
}

/** Push current live totals to the public OBS doc (e.g. after opening an old live stream). */
export async function refreshLiveOverlay(streamId: string) {
  const stream = await getStream(streamId);
  const live =
    stream && stream.status === "live" && !isTrashed(stream) ? stream : null;
  await publishOverlay(live);
}

export { formatStreamDate, formatStreamTitle, formatUptime } from "./streamLabel";

export function formatStreamWhen(start: number, end: number | null) {
  const startLabel = formatStreamTitle(start);
  if (!end) return `${startLabel} · live`;
  return `${startLabel} → ${formatStreamTitle(end)}`;
}

async function loadAllStreamSummaries(): Promise<StreamSummary[]> {
  const streamsQuery = query(streamsCol(), orderBy("start", "desc"));
  let snap;
  try {
    snap = await getDocs(streamsQuery);
  } catch (error) {
    console.error("[streams] list", error);
    await new Promise((resolve) => setTimeout(resolve, 400));
    snap = await getDocs(streamsQuery);
  }
  const streams: StreamSummary[] = [];
  for (const item of snap.docs) {
    try {
      streams.push(
        summarizeStream(ensureRoundOne(parseStream(item.id, item.data()))),
      );
    } catch (error) {
      console.error("[streams] skip unreadable stream", item.id, error);
    }
  }
  return streams;
}

/** Drop soft-deletes older than 7 days. Safe to call on page load. */
export async function purgeExpiredDeletedStreams(
  streams?: StreamSummary[],
) {
  const all = streams ?? (await loadAllStreamSummaries());
  const cutoff = Date.now() - STREAM_TRASH_MS;
  const expired = all.filter(
    (stream) => isTrashed(stream) && (stream.deletedAt as number) < cutoff,
  );
  if (expired.length === 0) return all;
  try {
    await Promise.all(expired.map((stream) => deleteDoc(streamRef(stream.id))));
  } catch (error) {
    console.error("[streams] trash purge", error);
    return all;
  }
  const gone = new Set(expired.map((stream) => stream.id));
  return all.filter((stream) => !gone.has(stream.id));
}

export async function listStreamBuckets(): Promise<{
  active: StreamSummary[];
  deleted: StreamSummary[];
}> {
  const remaining = await purgeExpiredDeletedStreams();
  return {
    active: remaining.filter((stream) => !isTrashed(stream)),
    deleted: remaining
      .filter((stream) => isTrashed(stream))
      .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)),
  };
}

export async function listStreams(): Promise<StreamSummary[]> {
  const { active } = await listStreamBuckets();
  return active;
}

export async function listDeletedStreams(): Promise<StreamSummary[]> {
  const { deleted } = await listStreamBuckets();
  return deleted;
}

export async function softDeleteStream(streamId: string) {
  const stream = await getStream(streamId);
  if (!stream || isTrashed(stream)) return stream;
  const now = Date.now();
  const wasLive = stream.status === "live";
  await updateDoc(streamRef(streamId), {
    deletedAt: now,
    ...(wasLive ? { status: "ended", end: stream.end ?? now } : {}),
    updatedAt: serverTimestamp(),
  });
  if (wasLive) {
    await setDoc(
      metaDoc(),
      { currentStreamId: null, updatedAt: serverTimestamp() },
      { merge: true },
    );
    await publishOverlay(null);
  }
  return getStream(streamId);
}

export async function restoreStream(streamId: string) {
  const stream = await getStream(streamId);
  if (!stream || !isTrashed(stream)) return stream;
  const deletedAt = stream.deletedAt as number;
  if (deletedAt < Date.now() - STREAM_TRASH_MS) {
    await deleteDoc(streamRef(streamId));
    return null;
  }
  await updateDoc(streamRef(streamId), {
    deletedAt: deleteField(),
    updatedAt: serverTimestamp(),
  });
  return getStream(streamId);
}

export async function getStream(streamId: string) {
  const snap = await getDoc(streamRef(streamId));
  if (!snap.exists()) return null;
  return ensureRoundOne(parseStream(snap.id, snap.data()));
}

export function watchStream(
  streamId: string,
  onData: (stream: BreakStream | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    streamRef(streamId),
    async (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      let stream = parseStream(snap.id, snap.data());
      if (stream.rounds.length === 0) {
        stream = ensureRoundOne(stream);
        await updateDoc(streamRef(streamId), {
          ordersJson: packedOrdersJson(stream.orders),
          roundsJson: packedRoundsJson(stream.rounds),
          orders: deleteField(),
          rounds: deleteField(),
        }).catch(() => {});
      }
      onData(stream);
    },
    (error) => onError?.(error),
  );
}

async function writeStream(stream: BreakStream) {
  await setDoc(
    streamRef(stream.id),
    {
      name: stream.name,
      start: stream.start,
      end: stream.end,
      feePct: stream.feePct,
      status: stream.status,
      packPrices: stream.packPrices || emptyPackPrices(),
      ordersJson: packedOrdersJson(stream.orders),
      roundsJson: packedRoundsJson(stream.rounds),
      orders: deleteField(),
      rounds: deleteField(),
      manual: stream.manual,
      nextBreak: stream.nextBreak ?? null,
      autoEnded: stream.autoEnded ?? false,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  await publishOverlay(
    stream.status === "live" && !isTrashed(stream) ? stream : null,
  );
}

export async function setRoundBreakCost(
  streamId: string,
  roundId: string,
  amount: number,
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  const safe = Math.max(0, Number(amount) || 0);
  stream.rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    const costs = round.costs.slice();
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
  await writeStream(stream);
  return stream;
}

export async function startStream(startedAt?: number | null) {
  const existing = await listStreams();
  const live = existing.find((stream) => stream.status === "live");
  if (live) await endStream(live.id);

  const prev = existing[0];
  const now = Date.now();
  const start =
    typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0
      ? Math.min(startedAt, now)
      : now;
  const roundId = newId();
  const packPrices = emptyPackPrices();
  let startCosts: ReturnType<typeof copyCostLines> = [];
  if (prev) {
    const prevFull = await getStream(prev.id);
    Object.assign(packPrices, normalizePackPrices(prevFull?.packPrices));
    const lastLineup = [...(prevFull?.rounds || [])]
      .reverse()
      .find((round) => round.costs.some(isInventoryLine));
    startCosts = copyCostLines(
      lastLineup?.costs.filter((line) => line.preset && line.barcode),
    );
  }
  const stream: BreakStream = {
    id: newId(),
    name: formatStreamTitle(start),
    start,
    end: null,
    feePct: prev?.feePct ?? 6,
    status: "live",
    deletedAt: null,
    packPrices,
    rounds: [
      {
        id: roundId,
        name: "Round 1",
        start,
        packs: 0,
        ppp: 0,
        costs: startCosts,
      },
    ],
    orders: {},
    manual: [],
  };

  await setDoc(streamRef(stream.id), {
    name: stream.name,
    start: stream.start,
    end: stream.end,
    feePct: stream.feePct,
    status: stream.status,
    deletedAt: stream.deletedAt,
    packPrices: stream.packPrices,
    ordersJson: packedOrdersJson(stream.orders),
    roundsJson: packedRoundsJson(stream.rounds),
    manual: stream.manual,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(
    metaDoc(),
    { currentStreamId: stream.id, updatedAt: serverTimestamp() },
    { merge: true },
  );
  await publishOverlay(stream);
  return stream;
}

/** Put an ended stream back live so the current show can keep polling. */
export async function resumeEndedStream(streamId: string) {
  const stream = await getStream(streamId);
  if (!stream || isTrashed(stream) || stream.status === "live") return stream;
  const live = (await listStreams()).find(
    (item) => item.status === "live" && item.id !== streamId,
  );
  if (live) {
    throw new Error("End the current live stream before resuming this one.");
  }
  const next: BreakStream = {
    ...stream,
    status: "live",
    end: null,
    autoEnded: false,
    idleFrom: Date.now(),
  };
  await updateDoc(streamRef(streamId), {
    status: "live",
    end: null,
    autoEnded: false,
    idleFrom: next.idleFrom,
    updatedAt: serverTimestamp(),
  });
  await setDoc(
    metaDoc(),
    { currentStreamId: streamId, updatedAt: serverTimestamp() },
    { merge: true },
  );
  await publishOverlay(next);
  return next;
}

export async function endStream(streamId: string) {
  const end = Date.now();
  await updateDoc(streamRef(streamId), {
    end,
    status: "ended",
    nextBreak: null,
    updatedAt: serverTimestamp(),
  });
  await setDoc(
    metaDoc(),
    { currentStreamId: null, updatedAt: serverTimestamp() },
    { merge: true },
  );
  await publishOverlay(null);
  return end;
}

/**
 * Close a stream at a chosen time and drop orders/rounds after that moment.
 * Used when End was clicked late and later shop sales should not stay on the show.
 */
export async function setStreamEnd(streamId: string, endedAt: number) {
  const stream = await getStream(streamId);
  if (!stream || isTrashed(stream)) return null;
  const now = Date.now();
  if (!Number.isFinite(endedAt) || endedAt <= 0) {
    throw new Error("Invalid end time");
  }
  const end = Math.min(Math.max(endedAt, stream.start), now);
  const orders = Object.fromEntries(
    Object.entries(stream.orders).filter(([, order]) => order.created <= end),
  );
  const manual = stream.manual.filter((order) => order.created <= end);
  const keptRoundIds = new Set([
    ...Object.values(orders).map((order) => order.roundId),
    ...manual.map((order) => order.roundId),
  ]);
  const rounds = stream.rounds.filter(
    (round) => round.start <= end || keptRoundIds.has(round.id),
  );
  const keptIds = new Set(rounds.map((round) => round.id));
  for (const round of stream.rounds) {
    if (keptIds.has(round.id)) continue;
    await restoreRoundInventory(round);
  }
  const next: BreakStream = {
    ...stream,
    orders,
    manual,
    rounds: rounds.length ? rounds : stream.rounds,
    end,
    status: "ended",
    nextBreak: null,
    autoEnded: false,
  };
  await writeStream(next);
  await setDoc(
    metaDoc(),
    { currentStreamId: null, updatedAt: serverTimestamp() },
    { merge: true },
  );
  return next;
}

/** Move the poll window back so TikTok orders from earlier in the show get pulled in. */
export async function setStreamStart(streamId: string, startedAt: number) {
  const stream = await getStream(streamId);
  if (!stream || isTrashed(stream)) return null;
  const now = Date.now();
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    throw new Error("Invalid start time");
  }
  const start = Math.min(startedAt, now);
  await updateDoc(streamRef(streamId), {
    start,
    idleFrom: now,
    updatedAt: serverTimestamp(),
  });
  return start;
}

export async function newRound(streamId: string) {
  const stream = await getStream(streamId);
  if (!stream || stream.status === "ended") return null;
  const last = stream.rounds[stream.rounds.length - 1];
  stream.rounds.push({
    id: newId(),
    name: `Round ${stream.rounds.length + 1}`,
    start: Date.now(),
    packs: last?.packs ?? 0,
    ppp: last?.ppp ?? 0,
    costs: copyCostLines(last?.costs),
  });
  await writeStream(stream);
  return stream;
}

export async function updateRound(
  streamId: string,
  roundId: string,
  patch: Partial<Pick<Round, "packs" | "ppp">>,
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  stream.rounds = stream.rounds.map((round) =>
    round.id === roundId
      ? {
          ...round,
          packs:
            patch.packs === undefined
              ? round.packs
              : Math.max(0, Math.floor(Number(patch.packs) || 0)),
          ppp:
            patch.ppp === undefined
              ? round.ppp
              : Math.max(0, Number(patch.ppp) || 0),
        }
      : round,
  );
  await writeStream(stream);
  return stream;
}

export async function updateFee(streamId: string, feePct: number) {
  await updateDoc(streamRef(streamId), {
    feePct: Math.max(0, Number(feePct) || 0),
    updatedAt: serverTimestamp(),
  });
}

/** Set universal $/each for a preset pack — updates every break's math. */
export async function updatePackPrice(
  streamId: string,
  name: string,
  unitPrice: number,
) {
  if (!(PRESET_COSTS as readonly string[]).includes(name)) return null;
  const stream = await getStream(streamId);
  if (!stream) return null;
  const safe = Math.max(0, Number(unitPrice) || 0);
  stream.packPrices = {
    ...normalizePackPrices(stream.packPrices),
    [name]: safe,
  };
  stream.rounds = stream.rounds.map((round) => ({
    ...round,
    // Clear legacy packs × $/pack so only universal prices drive cost.
    packs: 0,
    ppp: 0,
    costs: applyPackPricesToCosts(round.costs, stream.packPrices),
  }));
  await writeStream(stream);
  return stream;
}

/** Save pack counts for a break and pull the matching units from inventory FIFO. */
export async function setBreakPacks(
  streamId: string,
  roundId: string,
  packs: Record<string, number>,
) {
  const db = inventoryDb();
  const stockRef = sharedStockRef();
  let nextDatabase = parseDatabase(null);

  const nextStream = await runTransaction(db, async (tx) => {
    const [streamSnap, stockSnap, metaSnap] = await Promise.all([
      tx.get(streamRef(streamId)),
      tx.get(stockRef),
      tx.get(metaDoc()),
    ]);
    if (!streamSnap.exists()) throw new Error("Stream not found");
    const stream = ensureRoundOne(
      parseStream(streamSnap.id, streamSnap.data() as Record<string, unknown>),
    );
    if (isTrashed(stream)) throw new Error("Stream is in trash");
    const round = stream.rounds.find((entry) => entry.id === roundId);
    if (!round) throw new Error("Break not found");

    const applied = applyBreakPacks(
      stream,
      round,
      packs,
      parseDatabase(stockSnap.data()),
      normalizePackSkus(metaSnap.data()?.packSkus),
    );
    const rounds = stream.rounds.map((entry) =>
      entry.id === applied.round.id ? applied.round : entry,
    );
    nextDatabase = applied.database;

    tx.set(stockRef, {
      ...inventoryPayload(applied.database),
      updatedAt: new Date().toISOString(),
    });
    tx.set(
      streamRef(streamId),
      {
        ordersJson: packedOrdersJson(stream.orders),
        roundsJson: packedRoundsJson(rounds),
        orders: deleteField(),
        rounds: deleteField(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    tx.set(
      metaDoc(),
      {
        lastUnmapped: applied.lastUnmapped,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    return { ...stream, rounds };
  });

  cacheDatabaseLocally(nextDatabase);
  return nextStream;
}

export async function updateCostAmount(
  streamId: string,
  roundId: string,
  costId: string,
  amount: number,
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  stream.rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    return {
      ...round,
      costs: round.costs.map((line) => {
        if (line.id !== costId) return line;
        const nextAmount = Math.max(0, Number(amount) || 0);
        if (line.preset) {
          const qty = Math.max(0, Number(line.qty) || 0);
          const unitPrice = qty > 0 ? nextAmount / qty : nextAmount;
          return {
            ...line,
            amount: nextAmount,
            qty,
            unitPrice: Math.round(unitPrice * 100) / 100,
          };
        }
        return { ...line, amount: nextAmount };
      }),
    };
  });
  await writeStream(stream);
  return stream;
}

export async function updateCostLine(
  streamId: string,
  roundId: string,
  costId: string,
  patch: { qty?: number; unitPrice?: number; amount?: number },
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  stream.rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    return {
      ...round,
      costs: round.costs.map((line) => {
        if (line.id !== costId) return line;
        const qty =
          patch.qty === undefined
            ? Math.max(0, Number(line.qty) || 0)
            : Math.max(0, Math.floor(Number(patch.qty) || 0));
        const unitPrice =
          patch.unitPrice === undefined
            ? Math.max(0, Number(line.unitPrice) || 0)
            : Math.max(0, Number(patch.unitPrice) || 0);
        if (line.preset || patch.qty !== undefined || patch.unitPrice !== undefined) {
          return {
            ...line,
            qty,
            unitPrice,
            amount: Math.round(qty * unitPrice * 100) / 100,
          };
        }
        return {
          ...line,
          amount: Math.max(0, Number(patch.amount ?? line.amount) || 0),
        };
      }),
    };
  });
  await writeStream(stream);
  return stream;
}

export async function addCost(
  streamId: string,
  roundId: string,
  name: string,
  amount: number,
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  const trimmed = name.trim();
  if (!trimmed) return stream;
  stream.rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    return {
      ...round,
      costs: [
        ...round.costs,
        {
          id: newId(),
          name: trimmed,
          amount: Math.max(0, Number(amount) || 0),
          preset: false,
        },
      ],
    };
  });
  await writeStream(stream);
  return stream;
}

function appliedForLine(
  round: Round,
  line: { barcode?: string; name: string },
) {
  const applied = round.inventoryApplied || {};
  const skus = round.inventorySkus || {};
  if (line.barcode && applied[line.barcode] != null) {
    return Math.max(0, Math.floor(Number(applied[line.barcode]) || 0));
  }
  if (applied[line.name] != null) {
    return Math.max(0, Math.floor(Number(applied[line.name]) || 0));
  }
  const mapped = line.barcode || skus[line.name];
  if (mapped) {
    for (const [key, sku] of Object.entries(skus)) {
      if (sku === mapped && applied[key] != null) {
        return Math.max(0, Math.floor(Number(applied[key]) || 0));
      }
    }
  }
  return 0;
}

async function restoreRoundLine(round: Round, line: { barcode?: string; name: string }) {
  const qty = appliedForLine(round, line);
  const barcode =
    (line.barcode || round.inventorySkus?.[line.name] || "").trim();
  if (!barcode || qty <= 0) return;
  await transactDatabase((database) =>
    restoreBreakUnits(database, barcode, qty, round.id, line.name).database,
  );
}

async function restoreRoundInventory(round: Round) {
  const seen = new Set<string>();
  for (const line of round.costs) {
    const key = (line.barcode || line.name).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    await restoreRoundLine(round, line);
  }
  for (const [key, qty] of Object.entries(round.inventoryApplied || {})) {
    if (seen.has(key) || !(Number(qty) > 0)) continue;
    seen.add(key);
    await restoreRoundLine(round, {
      barcode: round.inventorySkus?.[key] || key,
      name: key,
    });
  }
}

export async function addBreakProduct(
  streamId: string,
  roundId: string,
  product: { barcode: string; name: string },
) {
  const stream = await getStream(streamId);
  if (!stream || stream.status === "ended") return null;
  const barcode = product.barcode.trim();
  const name = product.name.trim() || barcode;
  if (!barcode) return stream;
  const round = stream.rounds.find((entry) => entry.id === roundId);
  if (!round) return stream;
  if (round.costs.some((line) => line.barcode === barcode)) return stream;

  const strippingLegacy = !round.costs.some(isInventoryLine);
  if (strippingLegacy) {
    for (const line of round.costs.filter((item) => item.preset && !item.barcode)) {
      await restoreRoundLine(round, line);
    }
  }

  stream.rounds = stream.rounds.map((entry) => {
    if (entry.id !== roundId) return entry;
    const kept = strippingLegacy
      ? entry.costs.filter((line) => !(line.preset && !line.barcode))
      : entry.costs;
    const nextApplied = { ...(entry.inventoryApplied || {}) };
    const nextSkus = { ...(entry.inventorySkus || {}) };
    if (strippingLegacy) {
      for (const line of entry.costs) {
        if (line.preset && !line.barcode) {
          delete nextApplied[line.name];
          delete nextSkus[line.name];
        }
      }
    }
    return {
      ...entry,
      costs: [
        ...kept,
        {
          id: newId(),
          name,
          barcode,
          amount: 0,
          qty: 0,
          unitPrice: 0,
          preset: true,
          fifo: true,
          fifoCostCents: 0,
        },
      ],
      inventoryApplied: nextApplied,
      inventorySkus: nextSkus,
    };
  });
  await writeStream(stream);
  return stream;
}

export async function removeBreakProduct(
  streamId: string,
  roundId: string,
  costId: string,
) {
  const stream = await getStream(streamId);
  if (!stream || stream.status === "ended") return null;
  const round = stream.rounds.find((entry) => entry.id === roundId);
  if (!round) return stream;
  const line = round.costs.find((item) => item.id === costId && item.preset);
  if (!line) return stream;
  await restoreRoundLine(round, line);
  stream.rounds = stream.rounds.map((entry) => {
    if (entry.id !== roundId) return entry;
    const nextApplied = { ...(entry.inventoryApplied || {}) };
    const nextSkus = { ...(entry.inventorySkus || {}) };
    if (line.barcode) {
      delete nextApplied[line.barcode];
      delete nextSkus[line.barcode];
    }
    delete nextApplied[line.name];
    delete nextSkus[line.name];
    return {
      ...entry,
      costs: entry.costs.filter((item) => item.id !== costId),
      inventoryApplied: nextApplied,
      inventorySkus: nextSkus,
    };
  });
  await writeStream(stream);
  return stream;
}

export async function deleteCost(
  streamId: string,
  roundId: string,
  costId: string,
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  stream.rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    return {
      ...round,
      costs: round.costs.filter((line) => line.id !== costId || line.preset),
    };
  });
  await writeStream(stream);
  return stream;
}

export async function addManualSale(
  streamId: string,
  buyer: string,
  amount: number,
  roundId?: string,
) {
  const stream = await getStream(streamId);
  if (!stream || stream.status === "ended") return null;
  const last = stream.rounds[stream.rounds.length - 1];
  const targetRound = roundId || last?.id;
  if (!targetRound) return null;
  stream.manual.push({
    id: newId(),
    buyer: buyer.trim() || "manual",
    amount: Math.max(0, Number(amount) || 0),
    status: "paid",
    created: Date.now(),
    roundId: targetRound,
    manual: true,
  });
  await writeStream(stream);
  return stream;
}

export async function toggleManualSale(streamId: string, orderId: string) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  stream.manual = stream.manual.map((order) =>
    order.id === orderId
      ? {
          ...order,
          status: order.status === "paid" ? "failed" : "paid",
        }
      : order,
  );
  await writeStream(stream);
  return stream;
}

export async function deleteManualSale(streamId: string, orderId: string) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  stream.manual = stream.manual.filter((order) => order.id !== orderId);
  await writeStream(stream);
  return stream;
}

export async function moveOrder(
  streamId: string,
  orderId: string,
  roundId: string,
) {
  const stream = await getStream(streamId);
  if (!stream) return null;
  if (stream.orders[orderId]) {
    stream.orders[orderId] = { ...stream.orders[orderId], roundId };
  } else {
    stream.manual = stream.manual.map((order) =>
      order.id === orderId ? { ...order, roundId } : order,
    );
  }
  await writeStream(stream);
  return stream;
}
