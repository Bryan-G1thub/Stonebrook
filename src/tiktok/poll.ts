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
    // #region agent log
    fetch("http://127.0.0.1:7272/ingest/fa613cc3-6161-43d2-aa4a-8a2dbaf5b5b1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": "568b64",
      },
      body: JSON.stringify({
        sessionId: "568b64",
        hypothesisId: "D",
        location: "poll.ts:runTikTokPoll",
        message: "poll write rounds applied snapshot",
        data: {
          changed,
          rounds: rounds
            .filter((round) => round.breakNumber === 314 || round.inventoryApplied)
            .map((round) => ({
              id: round.id,
              breakNumber: round.breakNumber ?? null,
              inventoryApplied: round.inventoryApplied ?? null,
              qty: (round.costs || [])
                .filter((line) => line.preset)
                .map((line) => ({ name: line.name, qty: line.qty ?? 0, amount: line.amount })),
            })),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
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
