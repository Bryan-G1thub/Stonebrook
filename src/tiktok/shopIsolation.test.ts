import { dropForeignShopOrders } from "./client";

const kept = dropForeignShopOrders(
  {
    keep: { id: "keep", created: 200, manual: false },
    foreign: { id: "foreign", created: 200, manual: false },
    manual: { id: "manual", created: 200, manual: true },
    old: { id: "old", created: 10, manual: false },
  },
  new Set(["keep"]),
  50,
);

if (!kept.changed) throw new Error("expected foreign order to drop");
if (!kept.orders.keep) throw new Error("kept shop order missing");
if (kept.orders.foreign) throw new Error("foreign shop order stayed");
if (!kept.orders.manual) throw new Error("manual sale was dropped");
if (!kept.orders.old) throw new Error("pre-start order handling changed");

console.log("shop isolation prune ok");
