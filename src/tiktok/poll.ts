import { STREAM_IDLE_MINUTES, streamIdleEnd } from "@/dash/streamIdle";
import { ensureFreshTokens, fetchOrdersSinceDetailed } from "./client";
import {
  commitStreamPoll,
  endedStreamsToReconcile,
  findLiveStream,
  getPollStatus,
  loadTikTokTokens,
  reconcileEndedStreamShopOrders,
  saveTikTok2Board,
  saveTikTokTokens,
  writePollStatus,
} from "./store";
import { auctionSaleAmount, mapStatus } from "./client";

async function reconcileRecentEndedStreams(
  tokens: Awaited<ReturnType<typeof loadTikTokTokens>>,
) {
  if (!tokens?.shop_cipher) return;
  const streams = await endedStreamsToReconcile(tokens.shop_cipher);
  for (const ended of streams) {
    const since = Math.floor(ended.start / 1000) - 60;
    const fetched = await fetchOrdersSinceDetailed(tokens, since);
    const until = (ended.end || Date.now()) + 60_000;
    const list = fetched.orders.filter(
      (order) => (order.create_time || 0) * 1000 <= until,
    );
    const incomplete =
      fetched.totalCount != null && fetched.orders.length < fetched.totalCount;
    if (incomplete) continue;
    await reconcileEndedStreamShopOrders(ended.id, list, tokens.shop_cipher);
  }
}

export async function runTikTokPoll() {
  const [tokens, second] = await Promise.all([
    loadTikTokTokens(),
    loadTikTokTokens("tiktok2"),
  ]);
  const stream = await findLiveStream();
  if (!tokens) {
    const idle = stream ? await commitStreamPoll(stream.id, []) : null;
    await writePollStatus({
      connected: false,
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg: "not connected",
    });
    return {
      ok: true,
      skipped: true,
      reason: "not-connected" as const,
      ended: !!idle?.ended,
    };
  }

  if (!tokens.shop_cipher) {
    await writePollStatus({
      connected: true,
      shopName: tokens.shop_name || tokens.seller || null,
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg:
        "Turbo TCG TikTok is missing. Reconnect Turbo TCG.",
    });
    return { ok: true, skipped: true, reason: "missing-shop" as const };
  }

  if (second?.shop_cipher && second.shop_cipher === tokens.shop_cipher) {
    await writePollStatus({
      connected: true,
      shopName: tokens.shop_name || tokens.seller || null,
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg:
        "Turbo TCG is using the Auctions TikTok login. Reconnect Turbo TCG.",
    });
    return { ok: true, skipped: true, reason: "same-shop" as const };
  }

  if (!stream) {
    try {
      const refreshed = await ensureFreshTokens(tokens);
      if (refreshed.changed) await saveTikTokTokens(refreshed.tokens);
      await reconcileRecentEndedStreams(refreshed.tokens);
    } catch (error) {
      console.error("[tiktok/poll] ended reconcile", error);
    }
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
    const fetched = await fetchOrdersSinceDetailed(refreshed.tokens, since);
    const list = fetched.orders;
    const storedCount = Object.keys(stream.orders).length;
    const incompleteFetch =
      list.length < storedCount ||
      (fetched.totalCount != null && list.length < fetched.totalCount);
    const result = await commitStreamPoll(stream.id, list, {
      skipIdle: incompleteFetch,
      pruneMissing: !incompleteFetch,
    });
    if (!incompleteFetch) {
      try {
        await reconcileRecentEndedStreams(refreshed.tokens);
      } catch (error) {
        console.error("[tiktok/poll] ended reconcile", error);
      }
    }
    const orderCount = Object.keys(result?.stream.orders ?? stream.orders).length;

    const newestFetched = list.reduce(
      (max, order) => Math.max(max, Number(order.create_time) || 0),
      0,
    );
    const fetchNote =
      fetched.totalCount != null
        ? `fetched ${list.length}/${fetched.totalCount} since ${since} newest ${newestFetched}`
        : `fetched ${list.length} since ${since} newest ${newestFetched}`;
    const msg = result?.ended
      ? `stream auto-ended after ${STREAM_IDLE_MINUTES} min idle`
      : `ok · ${orderCount} orders · ${fetchNote}`;
    await writePollStatus({
      connected: true,
      shopName: refreshed.tokens.shop_name || refreshed.tokens.seller || null,
      lastPollAt: Date.now(),
      lastPollOk: true,
      lastPollMsg: msg,
      orderCount,
    });
    return {
      ok: true,
      skipped: false,
      changed: !!result?.changed,
      ended: !!result?.ended,
      orderCount,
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

/** Pull Turbo TCG Auctions orders onto the second-channel board only. */
export async function runTikTok2Poll() {
  const [tokens, main] = await Promise.all([
    loadTikTokTokens("tiktok2"),
    loadTikTokTokens("tiktok"),
  ]);
  if (!tokens) {
    await saveTikTok2Board({
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg: "not connected",
    });
    return { ok: true, skipped: true, reason: "not-connected" as const };
  }

  if (!tokens.shop_cipher) {
    await saveTikTok2Board({
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg:
        "Auctions TikTok shop is missing. Reconnect the Auctions shop.",
    });
    return { ok: true, skipped: true, reason: "missing-shop" as const };
  }

  if (
    main?.shop_cipher &&
    tokens.shop_cipher &&
    main.shop_cipher === tokens.shop_cipher
  ) {
    await saveTikTok2Board({
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg:
        "Second TikTok connect is the same shop as Turbo TCG. Reconnect the Auctions shop.",
    });
    return { ok: true, skipped: true, reason: "same-shop" as const };
  }

  try {
    const refreshed = await ensureFreshTokens(tokens, "tiktok2");
    if (refreshed.changed) await saveTikTokTokens(refreshed.tokens, "tiktok2");
    const since = Math.floor(Date.now() / 1000) - 48 * 60 * 60;
    const fetched = await fetchOrdersSinceDetailed(
      refreshed.tokens,
      since,
      "tiktok2",
    );
    const orders = fetched.orders
      .map((raw) => ({
        id: raw.id,
        buyer:
          raw.recipient_address?.name ||
          raw.buyer_email ||
          "buyer " + String(raw.user_id || "").slice(-4),
        amount: auctionSaleAmount(
          (raw.payment || {}) as Record<string, unknown>,
        ),
        status: mapStatus(raw.status),
        created: (raw.create_time || 0) * 1000,
        productName:
          raw.line_items
            ?.map((item) =>
              [item.product_name, item.sku_name, item.seller_sku]
                .filter(Boolean)
                .join(" "),
            )
            .join(" · ") || null,
      }))
      .sort((a, b) => b.created - a.created);
    await saveTikTok2Board({
      orders,
      lastPollAt: Date.now(),
      lastPollOk: true,
      lastPollMsg: `ok · ${orders.length} orders`,
    });
    return { ok: true, skipped: false, orderCount: orders.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "poll failed";
    await saveTikTok2Board({
      lastPollAt: Date.now(),
      lastPollOk: false,
      lastPollMsg: "error: " + message,
    });
    throw error;
  }
}

/** Catch up and auto-end a live stream that looks idle from stored orders. */
export async function settleIdleStream() {
  const stream = await findLiveStream();
  if (!stream || streamIdleEnd(stream) == null) return;
  const status = await getPollStatus();
  if (status.lastPollAt && Date.now() - status.lastPollAt < 30_000) return;
  try {
    await runTikTokPoll();
  } catch (error) {
    console.error("[tiktok/poll] idle check", error);
  }
}
