import type { Round, StreamOrder } from "./streamTypes";

export function parsePackedJson(value: unknown): unknown {
  if (typeof value !== "string" || !value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function packedOrdersJson(
  orders: Record<string, StreamOrder> | undefined,
) {
  return JSON.stringify(orders || {});
}

export function packedRoundsJson(rounds: Round[] | undefined) {
  return JSON.stringify(rounds || []);
}

export function streamOrdersFromData(
  data: Record<string, unknown>,
): Record<string, unknown> | null {
  const packed = parsePackedJson(data.ordersJson);
  if (packed && typeof packed === "object" && !Array.isArray(packed)) {
    return packed as Record<string, unknown>;
  }
  if (data.orders && typeof data.orders === "object" && !Array.isArray(data.orders)) {
    return data.orders as Record<string, unknown>;
  }
  return null;
}

export function streamRoundsFromData(data: Record<string, unknown>): unknown[] {
  const packed = parsePackedJson(data.roundsJson);
  if (Array.isArray(packed)) return packed;
  return Array.isArray(data.rounds) ? data.rounds : [];
}

/** True when orders/rounds are still stored as indexed maps or arrays. */
export function streamCollectionsNeedPack(data: Record<string, unknown>) {
  return data.orders != null || data.rounds != null;
}
