import type { BreakStream, StreamOrder } from "./streamTypes";

export type StreamHost = {
  id: string;
  name: string;
};

export type HostShift = {
  hostId: string;
  name: string;
  start: number;
  end: number | null;
};

export function cleanHostName(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function parseHostList(raw: unknown): StreamHost[] {
  const source =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return [];
          }
        })()
      : raw;
  if (!Array.isArray(source)) return [];
  const hosts: StreamHost[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const id = typeof (item as StreamHost).id === "string" ? (item as StreamHost).id : "";
    const name = cleanHostName((item as StreamHost).name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    hosts.push({ id, name });
  }
  return hosts.sort((a, b) => a.name.localeCompare(b.name));
}

export function parseHostShifts(raw: unknown): HostShift[] {
  const source =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return [];
          }
        })()
      : raw;
  if (!Array.isArray(source)) return [];
  return source
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as HostShift;
      const hostId = typeof row.hostId === "string" ? row.hostId : "";
      const name = cleanHostName(row.name);
      const start = Number(row.start);
      const end = row.end == null ? null : Number(row.end);
      if (!hostId || !name || !Number.isFinite(start) || start <= 0) return null;
      return {
        hostId,
        name,
        start,
        end: end != null && Number.isFinite(end) ? end : null,
      };
    })
    .filter((item): item is HostShift => !!item)
    .sort((a, b) => a.start - b.start);
}

export function currentHostShift(shifts: HostShift[]) {
  for (let index = shifts.length - 1; index >= 0; index -= 1) {
    if (shifts[index]?.end == null) return shifts[index];
  }
  return shifts[shifts.length - 1] || null;
}

export function hostAt(shifts: HostShift[], at: number) {
  for (let index = shifts.length - 1; index >= 0; index -= 1) {
    const shift = shifts[index];
    if (!shift) continue;
    if (at >= shift.start && (shift.end == null || at < shift.end)) return shift;
  }
  return null;
}

export function timeBelongsToHost(
  shifts: HostShift[],
  hostId: string,
  at: number,
) {
  return hostAt(shifts, at)?.hostId === hostId;
}

export function uniqueShiftHosts(shifts: HostShift[]) {
  const hosts: StreamHost[] = [];
  const seen = new Set<string>();
  for (const shift of shifts) {
    if (seen.has(shift.hostId)) continue;
    seen.add(shift.hostId);
    hosts.push({ id: shift.hostId, name: shift.name });
  }
  return hosts;
}

export function startHostShift(
  shifts: HostShift[],
  host: StreamHost,
  at: number,
): HostShift[] {
  const closed = closeOpenShifts(shifts, at);
  return [
    ...closed,
    { hostId: host.id, name: host.name, start: at, end: null },
  ];
}

export function closeOpenShifts(shifts: HostShift[], at: number): HostShift[] {
  return shifts.map((shift) =>
    shift.end == null ? { ...shift, end: Math.max(shift.start, at) } : shift,
  );
}

export function swapHostShift(
  shifts: HostShift[],
  host: StreamHost,
  at: number,
  fallbackStart: number,
): HostShift[] {
  const current = currentHostShift(shifts);
  if (current?.hostId === host.id && current.end == null) return shifts;
  if (shifts.length === 0) {
    return startHostShift([], host, fallbackStart);
  }
  return startHostShift(shifts, host, at);
}

function orderInHost(order: StreamOrder, shifts: HostShift[], hostId: string) {
  return timeBelongsToHost(shifts, hostId, order.created || 0);
}

export function streamForHost(
  stream: BreakStream,
  hostId: string | null,
): BreakStream {
  if (!hostId) return stream;
  const shifts = stream.hostShifts || [];
  if (shifts.length === 0) return stream;
  const orders: Record<string, StreamOrder> = {};
  for (const [id, order] of Object.entries(stream.orders)) {
    if (orderInHost(order, shifts, hostId)) orders[id] = order;
  }
  const manual = stream.manual.filter((order) =>
    orderInHost(order, shifts, hostId),
  );
  const used = new Set(
    [...Object.values(orders), ...manual].map((order) => order.roundId),
  );
  const liveHost = currentHostShift(shifts)?.hostId === hostId;
  const rounds = stream.rounds.filter((round, index) => {
    if (used.has(round.id)) return true;
    const last = index === stream.rounds.length - 1;
    return liveHost && stream.status === "live" && last;
  });
  return {
    ...stream,
    orders,
    manual,
    rounds: rounds.length > 0 ? rounds : stream.rounds.slice(-1),
  };
}
