import { gemPackChar, splitAuctionWheels } from "./auctionWheels";

function order(
  id: string,
  productName: string,
  amount: number,
  created: number,
) {
  return {
    id,
    buyer: "buyer",
    amount,
    status: "paid",
    created,
    productName,
  };
}

if (gemPackChar("✨GEM PACK(CH)*✨ Default 1") !== "*") {
  throw new Error("expected * slot");
}
if (gemPackChar("⭐GEM PACK(CH)⭐ Default 1") !== "") {
  throw new Error("expected blank slot");
}

const sample = [
  order("g1", "✨GEM PACK(CH)_✨ Default 1", 21, 1),
  order("p1", "💥DESTINED RIVALS 2X ETB💥💥 Default 1", 31, 2),
  order("gw", "Free Random Pack Giveaway (DO NOT BUY) Default", 0, 3),
  order("g2", "✨GEM PACK(CH),✨ Default 1", 15, 4),
  order("g3", "✨GEM PACK(CH)_✨ Default 1", 13, 5),
  order("g4", "✨GEM PACK(CH),✨ Default 1", 12, 6),
];

const split = splitAuctionWheels(sample, { g1: 20 });
if (split.wheels.length !== 3) {
  throw new Error(`expected 3 wheels, got ${split.wheels.length}`);
}
if (split.giveaways.length !== 1) {
  throw new Error("giveaway should be separate");
}
if (split.wheels[0]?.prize?.id !== "p1") {
  throw new Error("first wheel should end on the prize");
}
if (split.wheels[1]?.orders.map((row) => row.id).join(",") !== "g2,g3") {
  throw new Error("second wheel should start after the prize");
}
if (split.wheels[2]?.orders[0]?.id !== "g4") {
  throw new Error("repeated comma should start a new wheel");
}
if (split.wheels[0]?.gemCost !== 1.1) {
  throw new Error("gem pack cost should be 1.10");
}
if (split.wheels[0]?.prizeCost !== 20) {
  throw new Error("prize cost should use the streamer entry");
}
if (split.wheels[0]?.rev !== 52) {
  throw new Error("wheel sales should be sale price only");
}
if (split.completedWheels !== 1 || split.completedSpins !== 1) {
  throw new Error("average should use completed wheels only");
}
if (split.averageSpins !== 1) {
  throw new Error(`expected average 1, got ${split.averageSpins}`);
}

console.log("auction wheels ok");
