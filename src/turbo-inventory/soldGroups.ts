import type { Sale } from "./types";

export type SoldKind = "break" | "show" | "remove";

export type SoldLine = {
  key: string;
  barcode: string;
  qty: number;
  costCents: number;
  kind: SoldKind;
  channel: string;
  stream: string;
  breakLabel: string;
  note: string;
  usedFor: string;
  soldAt: string;
  saleIds: string[];
};

export type SoldMoment = {
  key: string;
  soldAt: string;
  dayKey: string;
  lines: SoldLine[];
};

export type SoldDay = {
  key: string;
  soldAt: string;
  moments: SoldMoment[];
};

export function saleKind(sale: Sale): SoldKind {
  if (sale.kind === "break" || sale.roundId) return "break";
  if (sale.kind === "remove" || sale.channel === "Removed") return "remove";
  return "show";
}

export function saleChannel(sale: Sale): string {
  const channel = sale.channel?.trim();
  if (channel) return channel;
  if (saleKind(sale) === "break") return "Main";
  if (saleKind(sale) === "remove") return "Removed";
  const parts = sale.stream.split("·").map((part) => part.trim());
  return parts.length > 1 ? parts[parts.length - 1] : sale.stream.trim() || "Sale";
}

export function saleUsedFor(sale: Sale): string {
  const kind = saleKind(sale);
  if (kind === "break") {
    const dest = [sale.stream.trim(), sale.breakLabel?.trim()]
      .filter(Boolean)
      .join(" · ");
    return dest ? `used for ${dest}` : "used for a break";
  }
  if (kind === "remove") {
    const note = sale.note?.trim();
    return note ? `removed · ${note}` : "removed";
  }
  const note = sale.note?.trim();
  return note ? `sold · ${note}` : "sold";
}

function localParts(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { dayKey: "unknown", minuteKey: "unknown", soldAt: iso };
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return {
    dayKey: `${year}-${month}-${day}`,
    minuteKey: `${year}-${month}-${day}T${hour}:${minute}`,
    soldAt: iso,
  };
}

function concatKey(sale: Sale): string {
  return [
    sale.barcode,
    saleKind(sale),
    saleChannel(sale),
    sale.stream.trim(),
    sale.roundId || "",
    sale.breakLabel || "",
    sale.note?.trim() || "",
    sale.batchId || "",
  ].join("|");
}

/** Collapse one-unit sale rows into counted lines, newest first. */
export function groupSoldLines(sales: Sale[]): SoldLine[] {
  const lines: SoldLine[] = [];
  const index = new Map<string, SoldLine>();

  const ordered = sales
    .slice()
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt) || b.id.localeCompare(a.id));

  for (const sale of ordered) {
    const moment = localParts(sale.soldAt).minuteKey;
    const key = `${moment}|${concatKey(sale)}`;
    const existing = index.get(key);
    if (existing) {
      existing.qty += 1;
      existing.costCents += sale.unitCostCents;
      existing.saleIds.push(sale.id);
      continue;
    }
    const line: SoldLine = {
      key,
      barcode: sale.barcode,
      qty: 1,
      costCents: sale.unitCostCents,
      kind: saleKind(sale),
      channel: saleChannel(sale),
      stream: sale.stream,
      breakLabel: sale.breakLabel || "",
      note: sale.note?.trim() || "",
      usedFor: saleUsedFor(sale),
      soldAt: sale.soldAt,
      saleIds: [sale.id],
    };
    index.set(key, line);
    lines.push(line);
  }

  return lines;
}

/** Group concatenated lines by local day, then by local minute. */
export function groupSoldTimeline(sales: Sale[]): SoldDay[] {
  const days: SoldDay[] = [];
  const dayIndex = new Map<string, SoldDay>();
  const momentIndex = new Map<string, SoldMoment>();

  for (const line of groupSoldLines(sales)) {
    const parts = localParts(line.soldAt);
    let day = dayIndex.get(parts.dayKey);
    if (!day) {
      day = { key: parts.dayKey, soldAt: line.soldAt, moments: [] };
      dayIndex.set(parts.dayKey, day);
      days.push(day);
    }
    let moment = momentIndex.get(parts.minuteKey);
    if (!moment) {
      moment = {
        key: parts.minuteKey,
        soldAt: line.soldAt,
        dayKey: parts.dayKey,
        lines: [],
      };
      momentIndex.set(parts.minuteKey, moment);
      day.moments.push(moment);
    }
    moment.lines.push(line);
  }

  return days;
}

export function formatSoldDay(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return date.toLocaleString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

export function formatSoldClock(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}
