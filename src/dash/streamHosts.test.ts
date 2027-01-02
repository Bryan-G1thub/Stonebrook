import {
  hostAt,
  parseHostShifts,
  streamForHost,
  swapHostShift,
} from "./streamHosts";
import type { BreakStream } from "./streamTypes";

const alex = { id: "a", name: "Alex" };
const sam = { id: "s", name: "Sam" };

const started = swapHostShift([], alex, 1000, 1000);
if (started[0]?.hostId !== "a" || started[0]?.end != null) {
  throw new Error("start should open Alex");
}

const swapped = swapHostShift(started, sam, 2000, 1000);
if (swapped[0]?.end !== 2000 || swapped[1]?.hostId !== "s") {
  throw new Error("swap should close Alex and open Sam");
}

if (hostAt(swapped, 1500)?.hostId !== "a") {
  throw new Error("1500 should still be Alex");
}
if (hostAt(swapped, 2000)?.hostId !== "s") {
  throw new Error("2000 should be Sam");
}

const parsed = parseHostShifts(JSON.stringify(swapped));
if (parsed.length !== 2) throw new Error("shifts should parse");

const stream: BreakStream = {
  id: "st",
  name: "Stream",
  start: 1000,
  end: null,
  feePct: 6,
  status: "live",
  deletedAt: null,
  packPrices: {},
  rounds: [
    { id: "r1", name: "Break 1", start: 1000, packs: 0, ppp: 0, costs: [] },
    { id: "r2", name: "Break 2", start: 2000, packs: 0, ppp: 0, costs: [] },
  ],
  orders: {
    o1: {
      id: "o1",
      buyer: "a",
      amount: 10,
      status: "paid",
      created: 1200,
      roundId: "r1",
    },
    o2: {
      id: "o2",
      buyer: "b",
      amount: 20,
      status: "paid",
      created: 2200,
      roundId: "r2",
    },
  },
  manual: [],
  hostShifts: swapped,
};

const mine = streamForHost(stream, "a");
if (Object.keys(mine.orders).join() !== "o1") {
  throw new Error("Alex should only keep his order");
}
if (mine.rounds.some((round) => round.id === "r2")) {
  throw new Error("Alex should not keep Sam's later break");
}

console.log("stream hosts ok");
