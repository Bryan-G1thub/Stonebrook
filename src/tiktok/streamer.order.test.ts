import { toStreamerView } from "./streamer";
import type { BreakStream, Round } from "@/dash/streamTypes";

function round(n: number): Round {
  return {
    id: `r${n}`,
    name: `#${n}`,
    start: n,
    packs: 0,
    ppp: 0,
    costs: [],
    breakNumber: n,
  };
}

const stream: BreakStream = {
  id: "s1",
  name: "wed",
  start: 1,
  end: null,
  feePct: 6,
  status: "live",
  deletedAt: null,
  packPrices: {},
  rounds: [round(337), round(340), round(338), round(339)],
  orders: {},
  manual: [],
};

const view = toStreamerView(stream);
if (view.liveBreakId !== "r340") {
  throw new Error(`expected live r340, got ${view.liveBreakId}`);
}
if (view.breaks[0]?.id !== "r340") {
  throw new Error(
    `live break should be first, got ${view.breaks.map((row) => row.label).join(",")}`,
  );
}
const rest = view.breaks
  .filter((row) => row.id !== view.liveBreakId && !row.upcoming)
  .map((row) => row.breakNumber);
if (rest.join(",") !== "339,338,337") {
  throw new Error(`expected 339,338,337 after live, got ${rest.join(",")}`);
}

console.log("hub order ok:", view.breaks.map((row) => row.label).join(" "));
