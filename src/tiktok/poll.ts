import {
  ensureFreshTokens,
  fetchOrdersSince,
  ingestOrders,
} from "./client";
import {
  findLiveStream,
  loadTikTokTokens,
  saveStreamOrders,
  saveTikTokTokens,
  writePollStatus,
} from "./store";

export async function runTikTokPoll() {
  const tokens = await loadTikTokTokens();
  if (!tokens) {
    await writePollStatus({
      connected: false,
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg: "not connected",
    });
    return { ok: true, skipped: true, reason: "not-connected" as const };
  }

  const stream = await findLiveStream();
  if (!stream) {
    await writePollStatus({
      connected: true,
      shopName: tokens.shop_name || tokens.seller || null,
      lastPollAt: Date.now(),
      lastPollOk: true,
      lastPollMsg: "no active stream",
    });
    return { ok: true, skipped: true, reason: "no-live-stream" as const };
  }

  try {
    const refreshed = await ensureFreshTokens(tokens);
    if (refreshed.changed) await saveTikTokTokens(refreshed.tokens);

    const since = Math.floor(stream.start / 1000) - 60;
    const list = await fetchOrdersSince(refreshed.tokens, since);
    const { orders, rounds, changed } = ingestOrders(stream, list);
    if (changed) await saveStreamOrders(stream, orders, rounds);

    const msg = `ok · ${Object.keys(orders).length} orders`;
    await writePollStatus({
      connected: true,
      shopName: refreshed.tokens.shop_name || refreshed.tokens.seller || null,
      lastPollAt: Date.now(),
      lastPollOk: true,
      lastPollMsg: msg,
      orderCount: Object.keys(orders).length,
    });
    return {
      ok: true,
      skipped: false,
      changed,
      orderCount: Object.keys(orders).length,
      streamId: stream.id,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "poll failed";
    await writePollStatus({
      connected: true,
      shopName: tokens.shop_name || tokens.seller || null,
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg: "error: " + message,
    });
    throw error;
  }
}
