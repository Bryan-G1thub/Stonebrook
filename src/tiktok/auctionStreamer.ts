import { FieldValue } from "firebase-admin/firestore";
import { turboWorkspaceId } from "@/dash/workspace";
import { adminDb } from "./admin";
import {
  auctionSaleAmount,
  ensureFreshTokens,
  fetchOrdersSinceDetailed,
  mapStatus,
} from "./client";
import { loadTikTokTokens, saveTikTokTokens } from "./store";
import type { TikTokRawOrder } from "./types";

export type AuctionOrder = {
  id: string;
  buyer: string;
  amount: number;
  status: string;
  created: number;
  productName: string | null;
};

export type AuctionStream = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  status: "live" | "ended";
  orders: AuctionOrder[];
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
};

function workspaceId() {
  return turboWorkspaceId();
}

function metaRef() {
  return adminDb().doc(`workspaces/${workspaceId()}`);
}

function streamsCol() {
  return adminDb().collection(`workspaces/${workspaceId()}/auctionStreams`);
}

function streamRef(streamId: string) {
  return streamsCol().doc(streamId);
}

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function streamerKeys() {
  return [process.env.STREAMER_KEY?.trim(), process.env.STREAMER2_KEY?.trim()].filter(
    (value): value is string => Boolean(value),
  );
}

export function auctionStreamerKeyOk(key: string | null | undefined) {
  if (!key) return false;
  return streamerKeys().includes(key);
}

export function auctionStreamerKeyConfigured() {
  return streamerKeys().length > 0;
}

function parseOrders(raw: unknown): AuctionOrder[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AuctionOrder =>
        !!item &&
        typeof item === "object" &&
        typeof (item as AuctionOrder).id === "string",
    );
  } catch {
    return [];
  }
}

function parseStream(
  id: string,
  data: Record<string, unknown> | undefined,
): AuctionStream {
  const start = typeof data?.start === "number" ? data.start : Date.now();
  return {
    id,
    name: typeof data?.name === "string" ? data.name : "Turbo TCG Auctions",
    start,
    end: typeof data?.end === "number" ? data.end : null,
    status: data?.status === "live" ? "live" : "ended",
    orders: parseOrders(data?.ordersJson).sort((a, b) => b.created - a.created),
    lastPollAt: typeof data?.lastPollAt === "number" ? data.lastPollAt : null,
    lastPollOk: typeof data?.lastPollOk === "boolean" ? data.lastPollOk : null,
    lastPollMsg:
      typeof data?.lastPollMsg === "string" ? data.lastPollMsg : "idle",
  };
}

function mapOrder(raw: TikTokRawOrder): AuctionOrder {
  return {
    id: raw.id,
    buyer:
      raw.recipient_address?.name ||
      raw.buyer_email ||
      "buyer " + String(raw.user_id || "").slice(-4),
    amount: auctionSaleAmount((raw.payment || {}) as Record<string, unknown>),
    status: mapStatus(raw.status),
    created: (raw.create_time || 0) * 1000,
    productName:
      raw.line_items
        ?.map((item) =>
          [item.product_name, item.sku_name, item.seller_sku]
            .filter(Boolean)
            .join(" "),
        )
        .join(" · ") || null,
  };
}

export async function findLiveAuctionStream(): Promise<AuctionStream | null> {
  const snap = await streamsCol().where("status", "==", "live").limit(5).get();
  if (snap.empty) return null;
  const streams = snap.docs
    .map((docSnap) =>
      parseStream(docSnap.id, docSnap.data() as Record<string, unknown>),
    )
    .filter((stream) => stream.status === "live");
  streams.sort((a, b) => b.start - a.start);
  return streams[0] || null;
}

export async function getAuctionStreamerHub() {
  const stream = await findLiveAuctionStream();
  return {
    live: Boolean(stream),
    stream,
  };
}

export async function startAuctionStream(startedAt?: number | null) {
  const live = await findLiveAuctionStream();
  if (live) {
    throw new Error("An Auctions stream is already live.");
  }
  const now = Date.now();
  const start =
    typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0
      ? Math.min(startedAt, now)
      : now;
  const id = newId();
  await streamRef(id).set({
    name: "Turbo TCG Auctions",
    start,
    end: null,
    status: "live",
    ordersJson: "[]",
    lastPollAt: null,
    lastPollOk: null,
    lastPollMsg: "starting",
    createdAt: now,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await metaRef().set(
    { auctionCurrentStreamId: id, updatedAt: Date.now() },
    { merge: true },
  );
  return parseStream(id, {
    name: "Turbo TCG Auctions",
    start,
    status: "live",
    ordersJson: "[]",
  });
}

export async function endAuctionStream() {
  const live = await findLiveAuctionStream();
  if (!live) throw new Error("No live Auctions stream");
  const end = Date.now();
  await streamRef(live.id).set(
    {
      end,
      status: "ended",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await metaRef().set(
    { auctionCurrentStreamId: null, updatedAt: Date.now() },
    { merge: true },
  );
  return end;
}

export async function setAuctionStreamStart(startedAt: number) {
  const live = await findLiveAuctionStream();
  if (!live) throw new Error("No live Auctions stream");
  const now = Date.now();
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    throw new Error("Check the start time.");
  }
  const start = Math.min(startedAt, now);
  await streamRef(live.id).set(
    {
      start,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return start;
}

export async function pollLiveAuctionStream() {
  const stream = await findLiveAuctionStream();
  if (!stream) return { live: false as const, stream: null };

  const [tokens, main] = await Promise.all([
    loadTikTokTokens("tiktok2"),
    loadTikTokTokens("tiktok"),
  ]);

  const fail = async (msg: string) => {
    await streamRef(stream.id).set(
      {
        lastPollAt: Date.now(),
        lastPollOk: false,
        lastPollMsg: msg,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return {
      live: true as const,
      stream: { ...stream, lastPollAt: Date.now(), lastPollOk: false, lastPollMsg: msg },
    };
  };

  if (!tokens) return fail("Auctions TikTok is not connected.");
  if (!tokens.shop_cipher) {
    return fail("Auctions TikTok shop is missing. Reconnect the Auctions shop.");
  }
  if (main?.shop_cipher && main.shop_cipher === tokens.shop_cipher) {
    return fail(
      "Auctions TikTok is the same shop as Turbo TCG. Reconnect the Auctions shop.",
    );
  }

  try {
    const refreshed = await ensureFreshTokens(tokens, "tiktok2");
    if (refreshed.changed) await saveTikTokTokens(refreshed.tokens, "tiktok2");
    const since = Math.floor(stream.start / 1000) - 60;
    const fetched = await fetchOrdersSinceDetailed(
      refreshed.tokens,
      since,
      "tiktok2",
    );
    const fetchedOrders = fetched.orders
      .filter((order) => (order.create_time || 0) * 1000 >= stream.start)
      .map(mapOrder);
    const incomplete =
      fetched.totalCount != null && fetched.orders.length < fetched.totalCount;
    const byId = new Map<string, AuctionOrder>();
    if (incomplete) {
      for (const order of stream.orders) byId.set(order.id, order);
    }
    for (const order of fetchedOrders) byId.set(order.id, order);
    const orders = [...byId.values()]
      .filter((order) => order.created >= stream.start)
      .sort((a, b) => b.created - a.created);
    const lastPollAt = Date.now();
    const lastPollMsg = incomplete
      ? `partial · ${orders.length} orders`
      : `ok · ${orders.length} orders`;
    await streamRef(stream.id).set(
      {
        ordersJson: JSON.stringify(orders),
        lastPollAt,
        lastPollOk: true,
        lastPollMsg,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return {
      live: true as const,
      stream: {
        ...stream,
        orders,
        lastPollAt,
        lastPollOk: true,
        lastPollMsg,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "poll failed";
    return fail("error: " + message);
  }
}
