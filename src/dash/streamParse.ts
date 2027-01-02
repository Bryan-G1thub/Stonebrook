import { parseHostShifts } from "./streamHosts";
import { streamOrdersFromData, streamRoundsFromData } from "./streamPack";
import {
  PRESET_COSTS,
  type BreakStream,
  type CostLine,
  type NextBreakDraft,
  type Round,
  type StreamOrder,
} from "./streamTypes";

function uid() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function asMillis(value: unknown) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function presetCosts(): CostLine[] {
  return [];
}

export function costLineTotal(
  line: CostLine,
  packPrices?: Record<string, number>,
) {
  if (line.fifo) {
    return Math.max(0, Number(line.amount) || 0);
  }
  if (line.preset || line.qty != null || line.unitPrice != null) {
    const qty = Math.max(0, Number(line.qty) || 0);
    const unit = Math.max(
      0,
      Number(
        line.preset
          ? (packPrices?.[line.name] ?? line.unitPrice)
          : line.unitPrice,
      ) || 0,
    );
    return Math.round(qty * unit * 100) / 100;
  }
  return Math.max(0, Number(line.amount) || 0);
}

export function emptyPackPrices(): Record<string, number> {
  return Object.fromEntries(PRESET_COSTS.map((name) => [name, 0]));
}

export function normalizePackPrices(
  raw: unknown,
  fallbackRounds?: CostLine[][],
): Record<string, number> {
  const next = emptyPackPrices();
  if (raw && typeof raw === "object") {
    for (const name of PRESET_COSTS) {
      const value = (raw as Record<string, unknown>)[name];
      next[name] = Math.max(0, Number(value) || 0);
    }
  }
  // Older streams: lift $/each off the first preset line that has one.
  if (fallbackRounds) {
    for (const name of PRESET_COSTS) {
      if (next[name] > 0) continue;
      for (const costs of fallbackRounds) {
        const line = costs.find((item) => item.name === name && item.preset);
        const unit = Math.max(0, Number(line?.unitPrice) || 0);
        if (unit > 0) {
          next[name] = unit;
          break;
        }
      }
    }
  }
  return next;
}

/** Stamp stream-level $/each onto preset lines (qty unchanged). */
export function applyPackPricesToCosts(
  costs: CostLine[],
  packPrices: Record<string, number>,
): CostLine[] {
  return ensurePresetCostLines(costs).map((line) => {
    if (!line.preset) return line;
    const qty = Math.max(0, Number(line.qty) || 0);
    const unitPrice = Math.max(0, Number(packPrices[line.name]) || 0);
    return {
      ...line,
      unitPrice,
      amount: Math.round(qty * unitPrice * 100) / 100,
    };
  });
}

export function isInventoryLine(line: CostLine) {
  return Boolean(line.preset && line.barcode);
}

/** Products the streamer counts: inventory pulls if any, else leftover preset lines. */
export function streamerCountLines(costs: CostLine[]) {
  const lines = ensurePresetCostLines(costs);
  const inventory = lines.filter(isInventoryLine);
  if (inventory.length) return inventory;
  return lines.filter((line) => line.preset);
}

/** Normalize pack/inventory lines. Does not inject the old six presets. */
export function ensurePresetCostLines(costs: CostLine[]): CostLine[] {
  const next = costs.slice();
  return next.map((line) => {
    if (!line.preset) return line;
    const qty = Math.max(0, Number(line.qty) || 0);
    const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
    if (line.fifo) {
      return {
        ...line,
        qty,
        unitPrice,
        amount: Math.max(0, Number(line.amount) || 0),
        fifo: true,
        fifoCostCents: Math.max(
          0,
          Math.round(Number(line.fifoCostCents ?? line.amount * 100) || 0),
        ),
      };
    }
    return {
      ...line,
      qty,
      unitPrice,
      amount: Math.round(qty * unitPrice * 100) / 100,
    };
  });
}

function parseOrder(raw: Record<string, unknown>): StreamOrder | null {
  if (typeof raw.id !== "string") return null;
  const status =
    raw.status === "pending" || raw.status === "failed" ? raw.status : "paid";
  let parts: StreamOrder["parts"];
  if (raw.parts && typeof raw.parts === "object") {
    const p = raw.parts as Record<string, unknown>;
    parts = {
      sale: typeof p.sale === "number" ? p.sale : Number(p.sale) || 0,
      flag: !!p.flag,
      lines: Array.isArray(p.lines)
        ? p.lines
            .filter(
              (line): line is Record<string, unknown> =>
                !!line && typeof line === "object",
            )
            .map((line) => ({
              label: typeof line.label === "string" ? line.label : "",
              amount:
                typeof line.amount === "number"
                  ? line.amount
                  : Number(line.amount) || 0,
              flag: !!line.flag,
            }))
        : [],
    };
  }
  const storedAmount =
    typeof raw.amount === "number" ? raw.amount : Number(raw.amount) || 0;
  const originalItem = parts?.lines.find(
    (line) => line.label === "Original item price",
  )?.amount;
  // Heal spins stored from discounted sub_total so they match TikTok Sale price.
  const amount =
    originalItem && originalItem > storedAmount ? originalItem : storedAmount;
  return {
    id: raw.id,
    buyer: typeof raw.buyer === "string" ? raw.buyer : "buyer",
    amount,
    status,
    created: asMillis(raw.created),
    roundId: typeof raw.roundId === "string" ? raw.roundId : "",
    manual: !!raw.manual,
    raw_status: typeof raw.raw_status === "string" ? raw.raw_status : undefined,
    parts,
    breakNumber:
      typeof raw.breakNumber === "number"
        ? raw.breakNumber
        : raw.breakNumber == null
          ? null
          : Number(raw.breakNumber) || null,
    productName: typeof raw.productName === "string" ? raw.productName : null,
    productId: typeof raw.productId === "string" ? raw.productId : null,
    duplicate: !!raw.duplicate,
    giveaway: !!raw.giveaway,
  };
}

function parseRound(raw: Record<string, unknown>): Round | null {
  if (typeof raw.id !== "string") return null;
  const costs: CostLine[] = [];
  if (Array.isArray(raw.costs)) {
    for (const line of raw.costs) {
      if (!line || typeof line !== "object") continue;
      const item = line as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.name !== "string") continue;
      const amount =
        typeof item.amount === "number" ? item.amount : Number(item.amount) || 0;
      const qty =
        item.qty == null
          ? undefined
          : typeof item.qty === "number"
            ? item.qty
            : Number(item.qty) || 0;
      const unitPrice =
        item.unitPrice == null
          ? undefined
          : typeof item.unitPrice === "number"
            ? item.unitPrice
            : Number(item.unitPrice) || 0;
      const fifo = !!item.fifo;
      const fifoCostCents =
        item.fifoCostCents == null
          ? undefined
          : Math.max(0, Math.round(Number(item.fifoCostCents) || 0));
      const fifoUnitCosts = Array.isArray(item.fifoUnitCosts)
        ? item.fifoUnitCosts
            .map((value) => Math.max(0, Math.round(Number(value) || 0)))
            .filter((value) => Number.isFinite(value))
        : undefined;
      costs.push({
        id: item.id,
        name: item.name,
        amount: fifo
          ? fifoCostCents != null
            ? fifoCostCents / 100
            : amount
          : amount,
        qty,
        unitPrice,
        preset: !!item.preset,
        barcode: typeof item.barcode === "string" ? item.barcode : undefined,
        fifo,
        fifoCostCents,
        fifoUnitCosts:
          fifoUnitCosts && fifoUnitCosts.length > 0 ? fifoUnitCosts : undefined,
      });
    }
  }

  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : "Round",
    start: asMillis(raw.start),
    packs: typeof raw.packs === "number" ? raw.packs : Number(raw.packs) || 0,
    ppp: typeof raw.ppp === "number" ? raw.ppp : Number(raw.ppp) || 0,
    costs: ensurePresetCostLines(costs),
    breakNumber:
      typeof raw.breakNumber === "number"
        ? raw.breakNumber
        : raw.breakNumber == null
          ? null
          : Number(raw.breakNumber) || null,
    productId: typeof raw.productId === "string" ? raw.productId : null,
    duplicate: !!raw.duplicate,
    duplicateNote:
      typeof raw.duplicateNote === "string" ? raw.duplicateNote : null,
    inventoryApplied: parseQtyMap(raw.inventoryApplied),
    inventorySkus: parseSkuMap(raw.inventorySkus),
  };
}

function parseQtyMap(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const next: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    next[key] = Math.max(0, Math.floor(Number(value) || 0));
  }
  return next;
}

function parseSkuMap(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) next[key] = value.trim();
  }
  return next;
}

function parseNextBreak(raw: unknown): NextBreakDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const breakNumber = Number(data.breakNumber);
  if (!Number.isInteger(breakNumber) || breakNumber < 1) return null;
  const packs = (Array.isArray(data.packs) ? data.packs : [])
    .filter(
      (pack): pack is Record<string, unknown> =>
        !!pack && typeof pack === "object",
    )
    .map((pack) => ({
      name: typeof pack.name === "string" ? pack.name : "",
      barcode: typeof pack.barcode === "string" && pack.barcode ? pack.barcode : null,
      qty: Math.max(0, Math.floor(Number(pack.qty) || 0)),
    }))
    .filter((pack) => pack.name || pack.barcode);
  return { breakNumber, packs };
}

export function parseStream(
  id: string,
  data: Record<string, unknown>,
): BreakStream {
  const status = data.status === "ended" || data.end != null ? "ended" : "live";
  const rawRounds = streamRoundsFromData(data);
  const rounds = rawRounds
    .map((item) =>
      item && typeof item === "object"
        ? parseRound(item as Record<string, unknown>)
        : null,
    )
    .filter((item): item is Round => !!item);

  const orders: Record<string, StreamOrder> = {};
  const rawOrders = streamOrdersFromData(data);
  if (rawOrders) {
    for (const [key, value] of Object.entries(rawOrders)) {
      if (!value || typeof value !== "object") continue;
      const order = parseOrder(value as Record<string, unknown>);
      if (order) orders[key] = order;
    }
  }

  const manual = Array.isArray(data.manual)
    ? data.manual
        .map((item) =>
          item && typeof item === "object"
            ? parseOrder(item as Record<string, unknown>)
            : null,
        )
        .filter((item): item is StreamOrder => !!item)
    : [];

  const packPrices = normalizePackPrices(
    data.packPrices,
    rounds.map((round) => round.costs),
  );

  return {
    id,
    name: typeof data.name === "string" && data.name ? data.name : "Stream",
    start: asMillis(data.start),
    end: data.end == null ? null : asMillis(data.end),
    feePct:
      typeof data.feePct === "number" ? data.feePct : Number(data.feePct) || 6,
    status,
    deletedAt: data.deletedAt == null ? null : asMillis(data.deletedAt),
    packPrices,
    rounds: rounds.map((round) => ({
      ...round,
      costs: ensurePresetCostLines(round.costs),
    })),
    orders,
    manual,
    createdAt: data.createdAt == null ? null : asMillis(data.createdAt),
    activeAt: data.activeAt == null ? null : asMillis(data.activeAt),
    idleFrom: data.idleFrom == null ? null : asMillis(data.idleFrom),
    autoEnded: !!data.autoEnded,
    nextBreak: parseNextBreak(data.nextBreak),
    hostShifts: parseHostShifts(data.hostsJson),
  };
}

export function ensureRoundOne(stream: BreakStream): BreakStream {
  if (stream.rounds.length > 0) return stream;
  const packPrices = normalizePackPrices(stream.packPrices);
  const round: Round = {
    id: uid(),
    name: "Round 1",
    start: stream.start,
    packs: 0,
    ppp: 0,
    costs: applyPackPricesToCosts(presetCosts(), packPrices),
  };
  return { ...stream, packPrices, rounds: [round] };
}

export function makePresetCosts() {
  return presetCosts();
}

export function copyCostLines(list?: CostLine[]) {
  const source = list && list.length ? list : presetCosts();
  return ensurePresetCostLines(
    source.map((line) => {
      const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
      // Next break keeps $/each; streamer re-enters pack counts.
      if (line.preset) {
        return {
          id: uid(),
          name: line.name,
          amount: 0,
          qty: 0,
          unitPrice: 0,
          preset: true,
          barcode: line.barcode,
          fifo: Boolean(line.barcode),
          fifoCostCents: 0,
          fifoUnitCosts: [],
        };
      }
      return {
        id: uid(),
        name: line.name,
        amount: Math.max(0, +line.amount || 0),
        qty: Math.max(0, Number(line.qty) || 0),
        unitPrice,
        preset: false,
      };
    }),
  );
}

export function newId() {
  return uid();
}
