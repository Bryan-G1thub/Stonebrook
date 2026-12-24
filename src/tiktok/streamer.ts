import { FieldValue } from "firebase-admin/firestore";
import { breakLabel } from "@/dash/breakNumber";
import { SPINS_PER_BREAK } from "@/dash/orderKind";
import { normalizePackSkus } from "@/dash/packSkuMap";
import { summarizeStream } from "@/dash/streamCalc";
import {
  ensurePresetCostLines,
  newId,
  parseStream,
} from "@/dash/streamParse";
import { PRESET_COSTS, type BreakStream } from "@/dash/streamTypes";
import { turboWorkspaceId } from "@/dash/workspace";
import { applyRoundPacks } from "@/turbo-inventory/breakStock";
import { inventoryPayload, parseDatabase } from "@/turbo-inventory/parse";
import { adminConfigured, adminDb } from "./admin";
import { findLiveStream } from "./store";

export function streamerKeyOk(key: string | null | undefined) {
  const expected = process.env.STREAMER_KEY?.trim();
  if (!expected || !key) return false;
  return key === expected;
}

export function streamerKeyConfigured() {
  return Boolean(process.env.STREAMER_KEY?.trim());
}

/** Public streamer hub payload — sales + pack counts only. */
export function toStreamerView(stream: BreakStream) {
  const summary = summarizeStream(stream);
  return {
    streamId: stream.id,
    name: stream.name,
    status: stream.status,
    start: stream.start,
    salesTotal: summary.totals.rev,
    spinsPerBreak: SPINS_PER_BREAK,
    packNames: [...PRESET_COSTS],
    breaks: summary.rounds
      .slice()
      .sort((a, b) => (a.breakNumber || 0) - (b.breakNumber || 0))
      .map((round) => {
        const costs = ensurePresetCostLines(round.costs);
        const packs = PRESET_COSTS.map((name) => {
          const line = costs.find((c) => c.name === name && c.preset);
          return {
            name,
            qty: Math.max(0, Number(line?.qty) || 0),
          };
        });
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
      }),
  };
}

export async function getLiveStreamerView() {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) return null;
  return toStreamerView(stream);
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

    const label =
      round.breakNumber != null ? breakLabel(round.breakNumber) : round.name;
    const applied = applyRoundPacks(inventory, {
      streamId: live.id,
      streamName: live.name,
      roundId,
      breakLabel: label,
      packs,
      packSkus,
      inventoryApplied: round.inventoryApplied,
      inventorySkus: round.inventorySkus,
    });

    const rounds = live.rounds.map((entry) => {
      if (entry.id !== roundId) return entry;
      let costs = ensurePresetCostLines(entry.costs);
      costs = costs.filter(
        (line) => !(line.name === "Break cost" && !line.preset),
      );
      costs = costs.map((line) => {
        if (!line.preset || !(line.name in packs)) return line;
        const qty = Math.max(0, Math.floor(Number(packs[line.name]) || 0));
        const cost = applied.lineCosts[line.name];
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
        lastUnmapped: applied.lastUnmapped,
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
