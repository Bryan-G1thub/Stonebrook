import { FieldValue } from "firebase-admin/firestore";
import { breakLabel } from "@/dash/breakNumber";
import { SPINS_PER_BREAK } from "@/dash/orderKind";
import { summarizeStream } from "@/dash/streamCalc";
import {
  ensurePresetCostLines,
  newId,
  parseStream,
} from "@/dash/streamParse";
import { PRESET_COSTS, type BreakStream } from "@/dash/streamTypes";
import { turboWorkspaceId } from "@/dash/workspace";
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

  const rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    let costs = ensurePresetCostLines(round.costs);
    // Drop legacy freeform "Break cost" lines from the old streamer flow.
    costs = costs.filter(
      (line) => !(line.name === "Break cost" && !line.preset),
    );
    costs = costs.map((line) => {
      if (!line.preset || !(line.name in packs)) return line;
      const qty = Math.max(0, Math.floor(Number(packs[line.name]) || 0));
      const unitPrice = Math.max(
        0,
        Number(stream.packPrices?.[line.name] ?? line.unitPrice) || 0,
      );
      return {
        ...line,
        qty,
        unitPrice,
        amount: Math.round(qty * unitPrice * 100) / 100,
      };
    });
    return { ...round, costs };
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
