import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
  type Unsubscribe,
} from "firebase/firestore";
import { inventoryDb } from "@/turbo-inventory/firebase";
import { summarizeStream } from "./streamCalc";
import {
  PRESET_COSTS,
  type BreakStream,
  type CostLine,
  type Round,
  type StreamOrder,
  type StreamSummary,
} from "./streamTypes";
import { turboWorkspaceId } from "./workspace";

export type { BreakStream, StreamSummary } from "./streamTypes";

function uid() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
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
  await publishOverlay(stream?.status === "live" ? stream : null);
}

function asMillis(value: unknown) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value) {
    return (value as Timestamp).toMillis();
  }
  return Date.now();
}

function presetCosts(): CostLine[] {
  return PRESET_COSTS.map((name) => ({
    id: uid(),
    name,
    amount: 0,
    preset: true,
  }));
}

function copyCosts(list?: CostLine[]) {
  const source = list && list.length ? list : presetCosts();
  return source.map((line) => ({
    id: uid(),
    name: line.name,
    amount: Math.max(0, +line.amount || 0),
    preset: !!line.preset,
  }));
}

function parseOrder(raw: Record<string, unknown>): StreamOrder | null {
  if (typeof raw.id !== "string") return null;
  const status =
    raw.status === "pending" || raw.status === "failed" ? raw.status : "paid";
  return {
    id: raw.id,
    buyer: typeof raw.buyer === "string" ? raw.buyer : "buyer",
    amount: typeof raw.amount === "number" ? raw.amount : Number(raw.amount) || 0,
    status,
    created: asMillis(raw.created),
    roundId: typeof raw.roundId === "string" ? raw.roundId : "",
    manual: !!raw.manual,
    raw_status: typeof raw.raw_status === "string" ? raw.raw_status : undefined,
  };
}

function parseRound(raw: Record<string, unknown>): Round | null {
  if (typeof raw.id !== "string") return null;
  const costs: CostLine[] = [];
  if (Array.isArray(raw.costs)) {
    for (const line of raw.costs) {
      if (!line || typeof line !== "object") continue;
      const item = line as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.name !== "string") continue;
      costs.push({
        id: item.id,
        name: item.name,
        amount: typeof item.amount === "number" ? item.amount : Number(item.amount) || 0,
        preset: !!item.preset,
      });
    }
  }

  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : "Round",
    start: asMillis(raw.start),
    packs: typeof raw.packs === "number" ? raw.packs : Number(raw.packs) || 0,
    ppp: typeof raw.ppp === "number" ? raw.ppp : Number(raw.ppp) || 0,
    costs,
  };
}

export function parseStream(
  id: string,
  data: Record<string, unknown>,
): BreakStream {
  const status = data.status === "ended" || data.end != null ? "ended" : "live";
  const rounds = Array.isArray(data.rounds)
    ? data.rounds
        .map((item) =>
          item && typeof item === "object"
            ? parseRound(item as Record<string, unknown>)
            : null,
        )
        .filter((item): item is Round => !!item)
    : [];

  const orders: Record<string, StreamOrder> = {};
  if (data.orders && typeof data.orders === "object") {
    for (const [key, value] of Object.entries(data.orders as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const order = parseOrder(value as Record<string, unknown>);
      if (order) orders[key] = order;
    }
  }

  const manual = Array.isArray(data.manual)
    ? data.manual
        .map((item) =>
          item && typeof item === "object"
            ? parseOrder(item as Record<string, unknown>)
            : null,
        )
        .filter((item): item is StreamOrder => !!item)
    : [];

  return {
    id,
    name: typeof data.name === "string" && data.name ? data.name : "Stream",
    start: asMillis(data.start),
    end: data.end == null ? null : asMillis(data.end),
    feePct: typeof data.feePct === "number" ? data.feePct : Number(data.feePct) || 6,
    status,
    rounds,
    orders,
    manual,
  };
}

function ensureRoundOne(stream: BreakStream): BreakStream {
  if (stream.rounds.length > 0) return stream;
  const round: Round = {
    id: uid(),
    name: "Round 1",
    start: stream.start,
    packs: 0,
    ppp: 0,
    costs: presetCosts(),
  };
  return { ...stream, rounds: [round] };
}

export function formatStreamWhen(start: number, end: number | null) {
  const startLabel = new Date(start).toLocaleString();
  if (!end) return `${startLabel} · live`;
  return `${startLabel} → ${new Date(end).toLocaleString()}`;
}

export async function listStreams(): Promise<StreamSummary[]> {
  const snap = await getDocs(query(streamsCol(), orderBy("start", "desc")));
  return snap.docs.map((item) =>
    summarizeStream(ensureRoundOne(parseStream(item.id, item.data()))),
  );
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
          rounds: stream.rounds,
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
      rounds: stream.rounds,
      orders: stream.orders,
      manual: stream.manual,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  await publishOverlay(stream.status === "live" ? stream : null);
}

export async function startStream(name: string) {
  const existing = await listStreams();
  const live = existing.find((stream) => stream.status === "live");
  if (live) await endStream(live.id);

  const prev = existing[0];
  const start = Date.now();
  const roundId = uid();
  const stream: BreakStream = {
    id: uid(),
    name: name.trim() || `Stream ${new Date(start).toLocaleString()}`,
    start,
    end: null,
    feePct: prev?.feePct ?? 6,
    status: "live",
    rounds: [
      {
        id: roundId,
        name: "Round 1",
        start,
        packs: 0,
        ppp: 0,
        costs: presetCosts(),
      },
    ],
    orders: {},
    manual: [],
  };

  await setDoc(streamRef(stream.id), {
    ...stream,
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

export async function endStream(streamId: string) {
  const end = Date.now();
  await updateDoc(streamRef(streamId), {
    end,
    status: "ended",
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

export async function newRound(streamId: string) {
  const stream = await getStream(streamId);
  if (!stream || stream.status === "ended") return null;
  const last = stream.rounds[stream.rounds.length - 1];
  stream.rounds.push({
    id: uid(),
    name: `Round ${stream.rounds.length + 1}`,
    start: Date.now(),
    packs: last?.packs ?? 0,
    ppp: last?.ppp ?? 0,
    costs: copyCosts(last?.costs),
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
      costs: round.costs.map((line) =>
        line.id === costId
          ? { ...line, amount: Math.max(0, Number(amount) || 0) }
          : line,
      ),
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
          id: uid(),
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
    id: uid(),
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
