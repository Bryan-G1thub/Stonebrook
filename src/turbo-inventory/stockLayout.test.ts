import { assembleInventory, chunkSales, stockDocumentPayload } from "./stockLayout";
import type { Sale } from "./types";

function sale(id: string, extra = ""): Sale {
  return {
    id,
    barcode: "299185961606",
    lotId: "lot-1",
    unitCostCents: 685,
    stream: "Thursday 5:00 PM",
    soldAt: "2027-01-01T00:00:00.000Z",
    kind: "break",
    roundId: "round-1",
    presetName: `Booster${extra}`,
  };
}

const many = Array.from({ length: 2500 }, (_, index) =>
  sale(`sale-${index}`, "x".repeat(200)),
);
const chunks = chunkSales(many);
if (chunks.length < 2) {
  throw new Error("expected sales to split across documents");
}
if (chunks.flat().length !== many.length) {
  throw new Error("chunking dropped sales");
}
for (const chunk of chunks) {
  const bytes = JSON.stringify(chunk).length;
  if (bytes > 700_000) throw new Error(`chunk too large: ${bytes}`);
}

const assembled = assembleInventory({
  stock: {
    products: [
      {
        barcode: "1",
        name: "Pack",
        updatedAt: "2027-01-01T00:00:00.000Z",
        imageUrl: null,
      },
    ],
    lots: [],
    sales: [sale("legacy")],
    channels: [],
    shortages: [],
    moves: [],
    salesChunks: 1,
  },
  salesChunks: [{ sales: [sale("chunked")] }],
  images: { byBarcode: { "1": "data:image/jpeg;base64,abc" } },
});
if (assembled.sales[0]?.id !== "chunked") {
  throw new Error("chunked sales should win over legacy stock sales");
}
if (assembled.products[0]?.imageUrl !== "data:image/jpeg;base64,abc") {
  throw new Error("local image was not restored");
}

const legacyWatch = assembleInventory({
  stock: {
    products: assembled.products,
    lots: [],
    sales: [sale("legacy")],
    channels: [],
    shortages: [],
    moves: [],
  },
});
if (legacyWatch.sales[0]?.id !== "legacy") {
  throw new Error("legacy stock sales should load when no sales chunks exist");
}

const payload = stockDocumentPayload(assembled, 1);
if ("sales" in payload) throw new Error("stock payload should omit sales");
if (payload.products[0]?.imageUrl) {
  throw new Error("stock payload should omit data-URL images");
}

console.log("stock layout ok");
