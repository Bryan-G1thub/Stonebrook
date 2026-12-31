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
import { parseStream, streamerCountLines } from "@/dash/streamParse";
import { turboWorkspaceId } from "@/dash/workspace";
import { inventoryPayload, parseDatabase } from "@/turbo-inventory/parse";
import { adminDb } from "./admin";
import { applyBreakPacks } from "./breakPacks";
import { ingestOrders } from "./client";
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

export async function getTikTok2Status(): Promise<{
  connected: boolean;
  shopName: string | null;
}> {
  const [tokens, meta] = await Promise.all([
    loadTikTokTokens("tiktok2"),
    metaRef().get(),
  ]);
  const tiktok2 = (meta.data()?.tiktok2 || {}) as Record<string, unknown>;
  return {
    connected: Boolean(tokens) || tiktok2.connected === true,
    shopName:
      (typeof tiktok2.shopName === "string" && tiktok2.shopName) ||
      tokens?.shop_name ||
      tokens?.seller ||
      null,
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

export async function findLiveStream(): Promise<BreakStream | null> {
  const snap = await streamsCol().where("status", "==", "live").limit(5).get();
  if (snap.empty) return null;
  const streams: BreakStream[] = snap.docs
    .map((docSnap: QueryDocumentSnapshot) =>
      parseStream(docSnap.id, docSnap.data() as Record<string, unknown>),
    )
    .filter((stream: BreakStream) => !stream.deletedAt);
  streams.sort((a, b) => b.start - a.start);
  return streams[0] || null;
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
  opts?: { skipIdle?: boolean },
) {
  const db = adminDb();
  const ref = streamsCol().doc(streamId);
  const stockRef = db.doc(`workspaces/${workspaceId()}/inventory/stock`);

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
    let changed = ingested.changed;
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
          const [stockSnap, metaSnap] = await Promise.all([
            tx.get(stockRef),
            tx.get(metaRef()),
          ]);
          const applied = applyBreakPacks(
            stream,
            target,
            packsForRound(draft, target),
            parseDatabase(stockSnap.data()),
            normalizePackSkus(metaSnap.data()?.packSkus),
          );
          rounds = rounds.map((round) =>
            round.id === target.id ? applied.round : round,
          );
          tx.set(
            stockRef,
            {
              ...inventoryPayload(applied.database),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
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
