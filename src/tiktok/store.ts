import {
  FieldValue,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { highestBreak, packsForRound } from "@/dash/nextBreak";
import { normalizePackSkus } from "@/dash/packSkuMap";
import { summarizeStream } from "@/dash/streamCalc";
import { streamIdleEnd } from "@/dash/streamIdle";
import type { BreakStream } from "@/dash/streamTypes";
import {
  packedOrdersJson,
  packedRoundsJson,
  streamCollectionsNeedPack,
} from "@/dash/streamPack";
import {
  copyCostLines,
  emptyPackPrices,
  isInventoryLine,
  newId,
  normalizePackPrices,
  parseStream,
  streamerCountLines,
} from "@/dash/streamParse";
import { formatStreamTitle } from "@/dash/streamLabel";
import { turboWorkspaceId } from "@/dash/workspace";
import { readAdminInventory, writeAdminInventory } from "@/turbo-inventory/stockAdmin";
import { adminDb } from "./admin";
import { applyBreakPacks } from "./breakPacks";
import { dropForeignShopOrders, ingestOrders } from "./client";
import type { PollStatus, TikTokRawOrder, TikTokTokens } from "./types";

function workspaceId() {
  return turboWorkspaceId();
}

function secretsRef(channel: "tiktok" | "tiktok2" = "tiktok") {
  return adminDb().doc(
    `workspaces/${workspaceId()}/secrets/${channel === "tiktok2" ? "tiktok2" : "tiktok"}`,
  );
}

function metaRef() {
  return adminDb().doc(`workspaces/${workspaceId()}`);
}

function streamsCol() {
  return adminDb().collection(`workspaces/${workspaceId()}/streams`);
}

function liveOverlayRef() {
  return adminDb().doc(`workspaces/${workspaceId()}/public/live`);
}

export async function loadTikTokTokens(
  channel: "tiktok" | "tiktok2" = "tiktok",
): Promise<TikTokTokens | null> {
  const snap = await secretsRef(channel).get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  if (typeof data.access_token !== "string" || !data.access_token) return null;
  return {
    access_token: data.access_token,
    access_expires: Number(data.access_expires) || 0,
    refresh_token: String(data.refresh_token || ""),
    refresh_expires: Number(data.refresh_expires) || 0,
    seller: typeof data.seller === "string" ? data.seller : undefined,
    shop_cipher: typeof data.shop_cipher === "string" ? data.shop_cipher : undefined,
    shop_name: typeof data.shop_name === "string" ? data.shop_name : undefined,
  };
}

export async function saveTikTokTokens(
  tokens: TikTokTokens,
  channel: "tiktok" | "tiktok2" = "tiktok",
) {
  await secretsRef(channel).set(
    {
      ...tokens,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  const metaKey = channel === "tiktok2" ? "tiktok2" : "tiktok";
  await metaRef().set(
    {
      [metaKey]: {
        connected: true,
        shopName: tokens.shop_name || tokens.seller || null,
        updatedAt: Date.now(),
      },
    },
    { merge: true },
  );
}

export type TikTok2Sale = {
  id: string;
  buyer: string;
  amount: number;
  status: string;
  created: number;
  productName: string | null;
};

export async function saveTikTok2Board(board: {
  orders?: TikTok2Sale[];
  lastPollAt: number;
  lastPollOk: boolean;
  lastPollMsg: string;
}) {
  const patch: Record<string, unknown> = {
    "tiktok2Board.lastPollAt": board.lastPollAt,
    "tiktok2Board.lastPollOk": board.lastPollOk,
    "tiktok2Board.lastPollMsg": board.lastPollMsg,
    "tiktok2Board.updatedAt": Date.now(),
  };
  if (board.orders) {
    patch["tiktok2Board.ordersJson"] = JSON.stringify(board.orders);
  }
  try {
    await metaRef().update(patch);
  } catch {
    await metaRef().set(
      {
        tiktok2Board: {
          ordersJson: JSON.stringify(board.orders || []),
          lastPollAt: board.lastPollAt,
          lastPollOk: board.lastPollOk,
          lastPollMsg: board.lastPollMsg,
          updatedAt: Date.now(),
        },
      },
      { merge: true },
    );
  }
}

export async function getTikTok2Status(): Promise<{
  connected: boolean;
  shopName: string | null;
  sameShop: boolean;
}> {
  const [tokens, main, meta] = await Promise.all([
    loadTikTokTokens("tiktok2"),
    loadTikTokTokens("tiktok"),
    metaRef().get(),
  ]);
  const tiktok2 = (meta.data()?.tiktok2 || {}) as Record<string, unknown>;
  const sameShop = Boolean(
    tokens?.shop_cipher &&
      main?.shop_cipher &&
      tokens.shop_cipher === main.shop_cipher,
  );
  return {
    connected: Boolean(tokens) || tiktok2.connected === true,
    shopName:
      (typeof tiktok2.shopName === "string" && tiktok2.shopName) ||
      tokens?.shop_name ||
      tokens?.seller ||
      null,
    sameShop,
  };
}

export async function getPollStatus(): Promise<PollStatus> {
  const [tokens, meta] = await Promise.all([loadTikTokTokens(), metaRef().get()]);
  const tiktok = (meta.data()?.tiktok || {}) as Record<string, unknown>;
  return {
    connected: Boolean(tokens),
    shopName:
      (typeof tiktok.shopName === "string" && tiktok.shopName) ||
      tokens?.shop_name ||
      tokens?.seller ||
      null,
    lastPollAt: typeof tiktok.lastPollAt === "number" ? tiktok.lastPollAt : null,
    lastPollOk:
      typeof tiktok.lastPollOk === "boolean" ? tiktok.lastPollOk : null,
    lastPollMsg:
      typeof tiktok.lastPollMsg === "string" ? tiktok.lastPollMsg : "idle",
    orderCount:
      typeof tiktok.orderCount === "number" ? tiktok.orderCount : undefined,
  };
}

export async function writePollStatus(
  patch: Partial<PollStatus> & { shopName?: string | null },
) {
  await metaRef().set(
    {
      tiktok: {
        ...patch,
        updatedAt: Date.now(),
      },
    },
    { merge: true },
  );
}

export async function getStreamById(
  streamId: string,
): Promise<BreakStream | null> {
  const id = streamId.trim();
  if (!id) return null;
  const snap = await streamsCol().doc(id).get();
  if (!snap.exists) return null;
  const stream = parseStream(snap.id, snap.data() as Record<string, unknown>);
  if (stream.deletedAt) return null;
  return stream;
}

export async function findLiveStream(): Promise<BreakStream | null> {
  const snap = await streamsCol().where("status", "==", "live").limit(5).get();
  if (snap.empty) return null;
  const streams: BreakStream[] = snap.docs
    .map((docSnap: QueryDocumentSnapshot) =>
      parseStream(docSnap.id, docSnap.data() as Record<string, unknown>),
    )
    .filter(
      (stream: BreakStream) => !stream.deletedAt && stream.status === "live",
    );
  streams.sort((a, b) => b.start - a.start);
  return streams[0] || null;
}

export async function adminEndStream(streamId: string) {
  const end = Date.now();
  const snap = await streamsCol().doc(streamId).get();
  const { parseHostShifts } = await import("@/dash/streamHosts");
  const { endShifts } = await import("./streamHostsAdmin");
  const hostShifts = endShifts(
    parseHostShifts(snap.data()?.hostsJson),
    end,
  );
  await streamsCol().doc(streamId).set(
    {
      end,
      status: "ended",
      nextBreak: null,
      hostsJson: JSON.stringify(hostShifts),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await metaRef().set(
    { currentStreamId: null, updatedAt: Date.now() },
    { merge: true },
  );
  await publishOverlayAdmin(null);
  return end;
}

export async function swapMainHost(host: { id: string; name: string }) {
  const live = await findLiveStream();
  if (!live) throw new Error("No live stream");
  const { swapShifts } = await import("./streamHostsAdmin");
  const hostShifts = swapShifts(
    live.hostShifts || [],
    host,
    Date.now(),
    live.start,
  );
  await streamsCol().doc(live.id).set(
    {
      hostsJson: JSON.stringify(hostShifts),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return hostShifts;
}

export async function adminStartStream(
  startedAt?: number | null,
  host?: { id: string; name: string } | null,
) {
  if (!host?.id || !host.name) {
    throw new Error("Pick a streamer.");
  }
  const live = await findLiveStream();
  if (live) await adminEndStream(live.id);

  const recent = await listRecentStreams(1);
  const prev = recent[0] || null;
  const now = Date.now();
  const start =
    typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0
      ? Math.min(startedAt, now)
      : now;
  const packPrices = emptyPackPrices();
  let startCosts: ReturnType<typeof copyCostLines> = [];
  if (prev) {
    Object.assign(packPrices, normalizePackPrices(prev.packPrices));
    const lastLineup = [...prev.rounds]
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
        id: newId(),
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
  await streamsCol().doc(stream.id).set({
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
    hostsJson: JSON.stringify([
      { hostId: host.id, name: host.name, start: stream.start, end: null },
    ]),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await metaRef().set(
    { currentStreamId: stream.id, updatedAt: Date.now() },
    { merge: true },
  );
  await publishOverlayAdmin(stream);
  return stream;
}

export async function listRecentStreams(limit = 40): Promise<BreakStream[]> {
  const snap = await streamsCol().orderBy("start", "desc").limit(limit).get();
  return snap.docs
    .map((docSnap: QueryDocumentSnapshot) =>
      parseStream(docSnap.id, docSnap.data() as Record<string, unknown>),
    )
    .filter((stream: BreakStream) => !stream.deletedAt);
}

/**
 * Ingest fetched orders into the latest copy of the stream, drop anything
 * after the idle window, and move pre-entered packs onto their break.
 */
export async function commitStreamPoll(
  streamId: string,
  list: TikTokRawOrder[],
  opts?: { skipIdle?: boolean; pruneMissing?: boolean },
) {
  const db = adminDb();
  const ref = streamsCol().doc(streamId);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const raw = snap.data() as Record<string, unknown>;
    const stream = parseStream(snap.id, raw);
    let needsPack = streamCollectionsNeedPack(raw);
    if (stream.status !== "live" || stream.deletedAt) return null;

    const cutoff = stream.start - 60_000;
    const keptOrders = Object.fromEntries(
      Object.entries(stream.orders).filter(
        ([, order]) => order.manual || order.created >= cutoff,
      ),
    );
    const keptRoundIds = new Set(
      Object.values(keptOrders).map((order) => order.roundId),
    );
    const keptRounds = stream.rounds.filter(
      (round) => round.start >= cutoff || keptRoundIds.has(round.id),
    );
    const pruned =
      Object.keys(keptOrders).length !== Object.keys(stream.orders).length ||
      keptRounds.length !== stream.rounds.length;
    if (pruned) {
      stream.orders = keptOrders;
      if (keptRounds.length) stream.rounds = keptRounds;
      stream.idleFrom = Date.now();
      needsPack = true;
    }

    if (opts?.pruneMissing) {
      const dropped = dropForeignShopOrders(
        stream.orders,
        new Set(list.map((order) => order.id)),
        cutoff,
      );
      if (dropped.changed) {
        stream.orders = dropped.orders;
        needsPack = true;
      }
    }

    let ingested = ingestOrders(
      stream,
      list.filter((order) => (order.create_time || 0) * 1000 >= cutoff),
    );
    const idleEnd = opts?.skipIdle
      ? null
      : streamIdleEnd(stream, ingested.orders);
    if (idleEnd != null) {
      ingested = ingestOrders(
        stream,
        list.filter(
          (raw) => stream.orders[raw.id] || (raw.create_time || 0) * 1000 < idleEnd,
        ),
      );
    }

    const { orders } = ingested;
    let rounds = ingested.rounds;
    let changed = ingested.changed || needsPack;
    let nextBreak = stream.nextBreak ?? null;

    if (nextBreak) {
      const draft = nextBreak;
      const target = rounds.find((round) => round.breakNumber === draft.breakNumber);
      const latest = highestBreak(rounds)?.breakNumber ?? 0;
      if (target) {
        const untouched = streamerCountLines(target.costs).every(
          (line) => !(Number(line.qty) > 0),
        );
        if (untouched && draft.packs.some((pack) => pack.qty > 0)) {
          const [inventory, metaSnap] = await Promise.all([
            readAdminInventory(tx),
            tx.get(metaRef()),
          ]);
          const applied = applyBreakPacks(
            stream,
            target,
            packsForRound(draft, target),
            inventory.database,
            normalizePackSkus(metaSnap.data()?.packSkus),
          );
          rounds = rounds.map((round) =>
            round.id === target.id ? applied.round : round,
          );
          writeAdminInventory(tx, applied.database, inventory.salesChunks);
          tx.set(
            metaRef(),
            {
              lastUnmapped: applied.lastUnmapped,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        }
        nextBreak = null;
        changed = true;
      } else if (latest > draft.breakNumber) {
        nextBreak = null;
        changed = true;
      }
    }

    const packed = {
      ordersJson: packedOrdersJson(orders),
      roundsJson: packedRoundsJson(rounds),
      orders: FieldValue.delete(),
      rounds: FieldValue.delete(),
    };

    if (idleEnd != null) {
      tx.set(
        ref,
        {
          ...packed,
          nextBreak: null,
          status: "ended",
          end: idleEnd,
          autoEnded: true,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      tx.set(
        metaRef(),
        { currentStreamId: null, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
      const ended: BreakStream = {
        ...stream,
        orders,
        rounds,
        nextBreak: null,
        status: "ended",
        end: idleEnd,
        autoEnded: true,
      };
      return { stream: ended, changed: true, ended: true };
    }

    if (changed || needsPack) {
      tx.set(
        ref,
        {
          ...packed,
          nextBreak,
          ...(pruned ? { idleFrom: stream.idleFrom } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    return {
      stream: { ...stream, orders, rounds, nextBreak },
      changed: changed || needsPack,
      ended: false,
    };
  });

  if (result?.changed) await publishOverlayAdmin(result.stream);
  return result;
}

export async function endedStreamsToReconcile(
  shopCipher: string,
): Promise<BreakStream[]> {
  const cutoff = Date.now() - 3 * 24 * 3600e3;
  const streams = await listRecentStreams(20);
  const pending: BreakStream[] = [];
  for (const stream of streams) {
    if (stream.deletedAt || stream.status !== "ended" || !stream.end) continue;
    if (stream.end < cutoff) continue;
    const snap = await streamsCol().doc(stream.id).get();
    if (snap.data()?.shopCipher === shopCipher) continue;
    pending.push(stream);
  }
  return pending;
}

export async function reconcileEndedStreamShopOrders(
  streamId: string,
  list: TikTokRawOrder[],
  shopCipher: string,
) {
  const db = adminDb();
  const ref = streamsCol().doc(streamId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const raw = snap.data() as Record<string, unknown>;
    const stream = parseStream(snap.id, raw);
    if (stream.deletedAt || stream.status === "live" || !stream.end) return;
    if (raw.shopCipher === shopCipher) return;

    const cutoff = stream.start - 60_000;
    const until = stream.end + 60_000;
    const windowed = list.filter((order) => {
      const created = (order.create_time || 0) * 1000;
      return created >= cutoff && created <= until;
    });
    const keptOrders = Object.fromEntries(
      Object.entries(stream.orders).filter(
        ([, order]) =>
          order.manual || (order.created >= cutoff && order.created <= until),
      ),
    );
    stream.orders = keptOrders;
    const dropped = dropForeignShopOrders(
      stream.orders,
      new Set(windowed.map((order) => order.id)),
      cutoff,
    );
    stream.orders = dropped.orders;
    const ingested = ingestOrders(stream, windowed);
    tx.set(
      ref,
      {
        ordersJson: packedOrdersJson(ingested.orders),
        roundsJson: packedRoundsJson(ingested.rounds),
        orders: FieldValue.delete(),
        rounds: FieldValue.delete(),
        shopCipher,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });
}

async function publishOverlayAdmin(stream: BreakStream | null) {
  if (!stream || stream.status !== "live") {
    await liveOverlayRef().set({
      live: false,
      streamId: null,
      name: "",
      net: 0,
      roundName: "",
      roundNet: 0,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return;
  }
  const summary = summarizeStream(stream);
  const last = summary.rounds[summary.rounds.length - 1];
  await liveOverlayRef().set({
    live: true,
    streamId: stream.id,
    name: stream.name,
    net: summary.totals.net,
    roundName: last?.name ?? "Round",
    roundNet: last?.net ?? 0,
    updatedAt: FieldValue.serverTimestamp(),
  });
}
