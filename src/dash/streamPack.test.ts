import { parseStream } from "./streamParse";
import {
  packedOrdersJson,
  packedRoundsJson,
  streamCollectionsNeedPack,
} from "./streamPack";

const orders = {
  a1: {
    id: "a1",
    buyer: "buyer",
    amount: 12,
    status: "paid" as const,
    created: 1000,
    roundId: "r1",
  },
};
const rounds = [
  {
    id: "r1",
    name: "Round 1",
    start: 1000,
    packs: 0,
    ppp: 0,
    costs: [],
    breakNumber: 341,
  },
];

const packed = parseStream("live", {
  name: "Wednesday",
  start: 1000,
  status: "live",
  ordersJson: packedOrdersJson(orders),
  roundsJson: packedRoundsJson(rounds),
});
if (packed.orders.a1?.amount !== 12) throw new Error("packed orders should parse");
if (packed.rounds[0]?.breakNumber !== 341) {
  throw new Error("packed rounds should parse");
}

const legacy = parseStream("live", {
  name: "Wednesday",
  start: 1000,
  status: "live",
  orders,
  rounds,
});
if (legacy.orders.a1?.amount !== 12) throw new Error("legacy orders should parse");
if (legacy.rounds[0]?.id !== "r1") throw new Error("legacy rounds should parse");

if (!streamCollectionsNeedPack({ orders, rounds })) {
  throw new Error("legacy maps should need packing");
}
if (streamCollectionsNeedPack({ ordersJson: "{}", roundsJson: "[]" })) {
  throw new Error("packed streams should not need packing");
}

console.log("streamPack tests passed");
