import type { AuctionStream } from "./auctionStreamer";
import { prizesFromAuctionStream } from "./auctionStreamer";

const stream: AuctionStream = {
  id: "s1",
  name: "Auctions",
  start: 1_000,
  end: 9_000,
  status: "ended",
  orders: [
    {
      id: "g1",
      buyer: "a",
      amount: 21,
      status: "paid",
      created: 2_000,
      productName: "✨GEM PACK(CH)_✨ Default 1",
    },
    {
      id: "p1",
      buyer: "b",
      amount: 31,
      status: "paid",
      created: 3_000,
      productName: "💥DESTINED RIVALS 2X ETB💥 Default 1",
    },
    {
      id: "g2",
      buyer: "c",
      amount: 15,
      status: "paid",
      created: 4_000,
      productName: "✨GEM PACK(CH),✨ Default 1",
    },
  ],
  prizeCosts: { g1: 20 },
  hostShifts: [
    { hostId: "gio", name: "Gio", start: 1_000, end: null },
  ],
  lastPollAt: null,
  lastPollOk: null,
  lastPollMsg: "",
};

const prizes = prizesFromAuctionStream(stream);
if (prizes.length !== 1) {
  throw new Error(`expected 1 prize, got ${prizes.length}`);
}
if (prizes[0]?.title !== "💥DESTINED RIVALS 2X ETB💥") {
  throw new Error(`unexpected title ${prizes[0]?.title}`);
}
if (prizes[0]?.wheel !== 1 || prizes[0]?.amount !== 31) {
  throw new Error("prize should keep wheel number and sale");
}
if (prizes[0]?.prizeCost !== 20 || prizes[0]?.hostName !== "Gio") {
  throw new Error("prize should keep cost and host");
}

console.log("auction prizes ok");
