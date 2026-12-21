import { countsAsSpin } from "./orderKind";
import type { BreakStream, StreamOrder } from "./streamTypes";

function csvCell(value: string | number) {
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function breakLabelForOrder(
  order: StreamOrder,
  roundsById: Map<string, { breakNumber?: number | null; name: string }>,
) {
  if (order.breakNumber != null) return `#${order.breakNumber}`;
  const round = roundsById.get(order.roundId);
  if (round?.breakNumber != null) return `#${round.breakNumber}`;
  return round?.name || "";
}

/** Paid spins, oldest → newest, with 1-based spin index. */
export function spinsForExport(
  orders: StreamOrder[],
  roundsById?: Map<string, { breakNumber?: number | null; name: string }>,
) {
  const map = roundsById || new Map();
  return orders
    .filter((order) => countsAsSpin(order))
    .slice()
    .sort((a, b) => a.created - b.created)
    .map((order, index) => {
      const salePrice = Math.round(Number(order.amount) * 100) / 100;
      return {
        spin: index + 1,
        breakLabel: breakLabelForOrder(order, map),
        name: (order.productName || order.buyer || "").trim(),
        salePrice,
      };
    })
    // Guard: never ship $0 rows (tiny amounts that round down, etc.).
    .filter((row) => row.salePrice > 0)
    .map((row, index) => ({ ...row, spin: index + 1 }));
}

export function allStreamOrders(stream: BreakStream): StreamOrder[] {
  return [
    ...Object.values(stream.orders),
    ...stream.manual.map((order) => ({ ...order, manual: true as const })),
  ];
}

export function spinsToCsv(
  orders: StreamOrder[],
  roundsById?: Map<string, { breakNumber?: number | null; name: string }>,
) {
  const rows = spinsForExport(orders, roundsById);
  const total = Math.round(
    rows.reduce((sum, row) => sum + row.salePrice, 0) * 100,
  ) / 100;
  const lines = [
    ["Spin", "Break", "Name", "Sale price"].map(csvCell).join(","),
    ...rows.map((row) =>
      [row.spin, row.breakLabel, row.name, row.salePrice]
        .map(csvCell)
        .join(","),
    ),
    ["", "", "TOTAL", total].map(csvCell).join(","),
  ];
  // BOM so Excel keeps emoji / UTF-8 names intact.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function downloadSpinsCsv(
  orders: StreamOrder[],
  filename: string,
  roundsById?: Map<string, { breakNumber?: number | null; name: string }>,
) {
  const csv = spinsToCsv(orders, roundsById);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}
