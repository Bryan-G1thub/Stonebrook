import { countsAsSpin } from "./orderKind";
import type { StreamOrder } from "./streamTypes";

function csvCell(value: string | number) {
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Paid spins for a break, oldest → newest, with 1-based spin index. */
export function spinsForExport(orders: StreamOrder[]) {
  return orders
    .filter((order) => countsAsSpin(order))
    .slice()
    .sort((a, b) => a.created - b.created)
    .map((order, index) => ({
      spin: index + 1,
      name: (order.productName || order.buyer || "").trim(),
      salePrice: Math.round(Number(order.amount) * 100) / 100,
    }));
}

export function spinsToCsv(orders: StreamOrder[]) {
  const rows = spinsForExport(orders);
  const lines = [
    ["Spin", "Name", "Sale price"].map(csvCell).join(","),
    ...rows.map((row) =>
      [row.spin, row.name, row.salePrice].map(csvCell).join(","),
    ),
  ];
  // BOM so Excel keeps emoji / UTF-8 names intact.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function downloadSpinsCsv(
  orders: StreamOrder[],
  filename: string,
) {
  const csv = spinsToCsv(orders);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}
