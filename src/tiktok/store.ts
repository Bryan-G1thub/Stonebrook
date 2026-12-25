import {
  FieldValue,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { summarizeStream } from "@/dash/streamCalc";
import type { BreakStream } from "@/dash/streamTypes";
import { parseStream } from "@/dash/streamParse";
import { turboWorkspaceId } from "@/dash/workspace";
import { adminDb } from "./admin";
import type { PollStatus, TikTokTokens } from "./types";

function workspaceId() {
  return turboWorkspaceId();
}

function secretsRef() {
  return adminDb().doc(`workspaces/${workspaceId()}/secrets/tiktok`);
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

export async function loadTikTokTokens(): Promise<TikTokTokens | null> {
  const snap = await secretsRef().get();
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

export async function saveTikTokTokens(tokens: TikTokTokens) {
  await secretsRef().set(
    {
      ...tokens,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await metaRef().set(
    {
      tiktok: {
        connected: true,
        shopName: tokens.shop_name || tokens.seller || null,
        updatedAt: Date.now(),
      },
    },
    { merge: true },
  );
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

export async function saveStreamOrders(
  stream: BreakStream,
  orders: BreakStream["orders"],
  rounds?: BreakStream["rounds"],
) {
  const next: BreakStream = {
    ...stream,
    orders,
    rounds: rounds ?? stream.rounds,
  };
  await streamsCol().doc(stream.id).set(
    {
      orders,
      ...(rounds ? { rounds } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await publishOverlayAdmin(next);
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
