import {
  PRESET_COSTS,
  type BreakStream,
  type CostLine,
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
  return PRESET_COSTS.map((name) => ({
    id: uid(),
    name,
    amount: 0,
    preset: true,
  }));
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
  return {
    id: raw.id,
    buyer: typeof raw.buyer === "string" ? raw.buyer : "buyer",
    amount: typeof raw.amount === "number" ? raw.amount : Number(raw.amount) || 0,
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
      costs.push({
        id: item.id,
        name: item.name,
        amount: typeof item.amount === "number" ? item.amount : Number(item.amount) || 0,
        preset: !!item.preset,
      });
    }
  }

  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : "Round",
    start: asMillis(raw.start),
    packs: typeof raw.packs === "number" ? raw.packs : Number(raw.packs) || 0,
    ppp: typeof raw.ppp === "number" ? raw.ppp : Number(raw.ppp) || 0,
    costs,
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
  };
}

export function parseStream(
  id: string,
  data: Record<string, unknown>,
): BreakStream {
  const status = data.status === "ended" || data.end != null ? "ended" : "live";
  const rounds = Array.isArray(data.rounds)
    ? data.rounds
        .map((item) =>
          item && typeof item === "object"
            ? parseRound(item as Record<string, unknown>)
            : null,
        )
        .filter((item): item is Round => !!item)
    : [];

  const orders: Record<string, StreamOrder> = {};
  if (data.orders && typeof data.orders === "object") {
    for (const [key, value] of Object.entries(
      data.orders as Record<string, unknown>,
    )) {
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

  return {
    id,
    name: typeof data.name === "string" && data.name ? data.name : "Stream",
    start: asMillis(data.start),
    end: data.end == null ? null : asMillis(data.end),
    feePct:
      typeof data.feePct === "number" ? data.feePct : Number(data.feePct) || 6,
    status,
    deletedAt: data.deletedAt == null ? null : asMillis(data.deletedAt),
    rounds,
    orders,
    manual,
  };
}

export function ensureRoundOne(stream: BreakStream): BreakStream {
  if (stream.rounds.length > 0) return stream;
  const round: Round = {
    id: uid(),
    name: "Round 1",
    start: stream.start,
    packs: 0,
    ppp: 0,
    costs: presetCosts(),
  };
  return { ...stream, rounds: [round] };
}

export function makePresetCosts() {
  return presetCosts();
}

export function copyCostLines(list?: CostLine[]) {
  const source = list && list.length ? list : presetCosts();
  return source.map((line) => ({
    id: uid(),
    name: line.name,
    amount: Math.max(0, +line.amount || 0),
    preset: !!line.preset,
  }));
}

export function newId() {
  return uid();
}
