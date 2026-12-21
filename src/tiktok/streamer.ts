import { FieldValue } from "firebase-admin/firestore";
import { breakLabel } from "@/dash/breakNumber";
import { summarizeStream } from "@/dash/streamCalc";
import { parseStream } from "@/dash/streamParse";
import type { BreakStream } from "@/dash/streamTypes";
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

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export async function getLiveStreamerView() {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) return null;
  const summary = summarizeStream(stream);
  return {
    streamId: stream.id,
    name: stream.name,
    status: stream.status,
    start: stream.start,
    feePct: stream.feePct,
    totals: summary.totals,
    breaks: summary.rounds
      .slice()
      .sort((a, b) => (a.breakNumber || 0) - (b.breakNumber || 0))
      .map((round) => {
        const breakCost =
          round.costs.find((line) => line.name === "Break cost" && !line.preset)
            ?.amount ?? 0;
        return {
          id: round.id,
          name: round.name,
          breakNumber: round.breakNumber ?? null,
          label:
            round.breakNumber != null
              ? breakLabel(round.breakNumber)
              : round.name,
          packs: round.packs,
          ppp: round.ppp,
          breakCost,
          cost: round.cost,
          rev: round.rev,
          net: round.net,
          n: round.n,
          duplicate: !!round.duplicate,
          duplicateNote: round.duplicateNote || null,
        };
      }),
  };
}

export async function setLiveBreakCost(roundId: string, amount: number) {
  if (!adminConfigured()) throw new Error("Firebase Admin not configured");
  const stream = await findLiveStream();
  if (!stream) throw new Error("No live stream");
  const safe = Math.max(0, Number(amount) || 0);
  const rounds = stream.rounds.map((round) => {
    if (round.id !== roundId) return round;
    const existing = round.costs.find(
      (line) => line.name === "Break cost" && !line.preset,
    );
    if (existing) {
      return {
        ...round,
        costs: round.costs.map((line) =>
          line.id === existing.id ? { ...line, amount: safe } : line,
        ),
      };
    }
    return {
      ...round,
      costs: [
        ...round.costs,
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

  const next: BreakStream = { ...stream, rounds };
  return getLiveStreamerViewFrom(next);
}

function getLiveStreamerViewFrom(stream: BreakStream) {
  const summary = summarizeStream(stream);
  return {
    streamId: stream.id,
    name: stream.name,
    status: stream.status,
    start: stream.start,
    feePct: stream.feePct,
    totals: summary.totals,
    breaks: summary.rounds
      .slice()
      .sort((a, b) => (a.breakNumber || 0) - (b.breakNumber || 0))
      .map((round) => {
        const breakCost =
          round.costs.find((line) => line.name === "Break cost" && !line.preset)
            ?.amount ?? 0;
        return {
          id: round.id,
          name: round.name,
          breakNumber: round.breakNumber ?? null,
          label:
            round.breakNumber != null
              ? breakLabel(round.breakNumber)
              : round.name,
          packs: round.packs,
          ppp: round.ppp,
          breakCost,
          cost: round.cost,
          rev: round.rev,
          net: round.net,
          n: round.n,
          duplicate: !!round.duplicate,
          duplicateNote: round.duplicateNote || null,
        };
      }),
  };
}

/** Re-parse helper kept for tests / future admin tools. */
export function parseLiveStreamDoc(
  id: string,
  data: Record<string, unknown>,
) {
  return parseStream(id, data);
}
