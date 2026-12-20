import {
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
} from "firebase/firestore";
import { inventoryDb } from "@/turbo-inventory/firebase";

export type BreakStream = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  feePct: number;
  status: "live" | "ended";
};

function streamsCol(uid: string) {
  return collection(inventoryDb(), "breakTrackers", uid, "streams");
}

function metaDoc(uid: string) {
  return doc(inventoryDb(), "breakTrackers", uid);
}

function asMillis(value: unknown) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value) {
    return (value as Timestamp).toMillis();
  }
  return Date.now();
}

export function parseStream(id: string, data: Record<string, unknown>): BreakStream {
  const status = data.status === "ended" ? "ended" : "live";
  return {
    id,
    name: typeof data.name === "string" && data.name ? data.name : "Stream",
    start: asMillis(data.start),
    end: data.end == null ? null : asMillis(data.end),
    feePct: typeof data.feePct === "number" ? data.feePct : 6,
    status,
  };
}

export async function listStreams(uid: string): Promise<BreakStream[]> {
  const snap = await getDocs(query(streamsCol(uid), orderBy("start", "desc")));
  return snap.docs.map((item) => parseStream(item.id, item.data()));
}

export async function startStream(uid: string, name: string): Promise<BreakStream> {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const start = Date.now();
  const stream: BreakStream = {
    id,
    name: name.trim() || `Stream ${new Date(start).toLocaleString()}`,
    start,
    end: null,
    feePct: 6,
    status: "live",
  };

  await setDoc(doc(streamsCol(uid), id), {
    name: stream.name,
    start,
    end: null,
    feePct: stream.feePct,
    status: "live",
    createdAt: serverTimestamp(),
    rounds: [],
    orders: {},
  });
  await setDoc(
    metaDoc(uid),
    { currentStreamId: id, updatedAt: serverTimestamp() },
    { merge: true },
  );
  return stream;
}

export async function endStream(uid: string, streamId: string) {
  const end = Date.now();
  await updateDoc(doc(streamsCol(uid), streamId), {
    end,
    status: "ended",
  });
  await setDoc(
    metaDoc(uid),
    { currentStreamId: null, updatedAt: serverTimestamp() },
    { merge: true },
  );
  return end;
}

export function formatStreamWhen(start: number, end: number | null) {
  const startLabel = new Date(start).toLocaleString();
  if (!end) return `${startLabel} · live`;
  return `${startLabel} → ${new Date(end).toLocaleString()}`;
}
