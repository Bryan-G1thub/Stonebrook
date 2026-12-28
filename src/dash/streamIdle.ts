import { isOtherOrder } from "./orderKind";
import type { BreakStream, StreamOrder } from "./streamTypes";

/** A live stream with no activity for this long ends on its own. */
export const STREAM_IDLE_MINUTES = 45;
export const STREAM_IDLE_MS = STREAM_IDLE_MINUTES * 60 * 1000;

/**
 * When a live stream should have auto-ended, or null while it's still active.
 * Break orders, giveaways and manual sales count as activity. Shop orders
 * don't, so an overnight shop purchase can't keep a stream open.
 */
export function streamIdleEnd(
  stream: BreakStream,
  orders: Record<string, StreamOrder> = stream.orders,
  now = Date.now(),
): number | null {
  if (stream.status !== "live") return null;
  // Catch-up streams backdate start; the timer begins when tracking began.
  const baseline = Math.max(
    stream.start,
    stream.createdAt || 0,
    stream.idleFrom || 0,
  );
  const times: number[] = [];
  for (const order of Object.values(orders)) {
    if (order.created > baseline && !isOtherOrder(order)) times.push(order.created);
  }
  for (const order of stream.manual) {
    if (order.created > baseline) times.push(order.created);
  }
  if (stream.activeAt && stream.activeAt > baseline) times.push(stream.activeAt);
  times.sort((a, b) => a - b);

  let last = baseline;
  for (const time of times) {
    if (time - last >= STREAM_IDLE_MS) return last + STREAM_IDLE_MS;
    last = time;
  }
  return now - last >= STREAM_IDLE_MS ? last + STREAM_IDLE_MS : null;
}
