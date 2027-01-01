import { createHmac } from "crypto";
import { breakLabel, parseBreakNumber } from "@/dash/breakNumber";
import { isGiveawayTitle, isOtherOrder } from "@/dash/orderKind";
import type { BreakStream, Round, StreamOrder } from "@/dash/streamTypes";
import { copyCostLines, newId } from "@/dash/streamParse";
import { tiktokConfig, type TikTokChannel } from "./config";
import type {
  IngestOrder,
  OrderParts,
  TikTokLineItem,
  TikTokRawOrder,
  TikTokTokens,
} from "./types";

function r2(n: number) {
  return Math.round(n * 100) / 100;
}

function sign(
  pathname: string,
  params: Record<string, string | number>,
  body: string,
  appSecret: string,
) {
  const keys = Object.keys(params)
    .filter((k) => k !== "sign" && k !== "access_token")
    .sort();
  let s = pathname + keys.map((k) => k + String(params[k])).join("");
  if (body) s += body;
  s = appSecret + s + appSecret;
  return createHmac("sha256", appSecret).update(s).digest("hex");
}

async function tokenCall(
  params: Record<string, string>,
  channel: TikTokChannel = "tiktok",
) {
  const cfg = tiktokConfig(channel);
  const url =
    cfg.authHost +
    "/api/v2/token/" +
    (params.grant_type === "refresh_token" ? "refresh" : "get") +
    "?" +
    new URLSearchParams({
      app_key: cfg.appKey,
      app_secret: cfg.appSecret,
      ...params,
    });
  const json = (await (await fetch(url)).json()) as {
    code: number;
    message?: string;
    data: {
      access_token: string;
      access_token_expire_in: number;
      refresh_token: string;
      refresh_token_expire_in: number;
      seller_name?: string;
    };
  };
  if (json.code !== 0) {
    throw new Error("token: " + json.code + " " + json.message);
  }
  return json.data;
}

export async function exchangeAuthCode(
  code: string,
  channel: TikTokChannel = "tiktok",
  avoidShopCipher?: string,
): Promise<TikTokTokens> {
  const d = await tokenCall(
    {
      auth_code: code,
      grant_type: "authorized_code",
    },
    channel,
  );
  let tokens: TikTokTokens = {
    access_token: d.access_token,
    access_expires: d.access_token_expire_in * 1000,
    refresh_token: d.refresh_token,
    refresh_expires: d.refresh_token_expire_in * 1000,
    seller: d.seller_name,
  };
  const shops = (await tts(
    "GET",
    "/authorization/202309/shops",
    tokens,
    {},
    undefined,
    channel,
  )) as {
    shops?: { cipher: string; name: string }[];
  };
  const list = shops.shops || [];
  const shop = avoidShopCipher
    ? list.find((item) => item.cipher !== avoidShopCipher) || null
    : list[0];
  if (!shop) {
    throw new Error(
      avoidShopCipher
        ? channel === "tiktok2"
          ? "That login is Turbo TCG. Sign into Turbo TCG Auctions and connect again."
          : "That login is Turbo TCG Auctions. Sign into Turbo TCG and connect again."
        : "No shop authorized for this app",
    );
  }
  tokens = {
    ...tokens,
    shop_cipher: shop.cipher,
    shop_name: shop.name,
  };
  return tokens;
}

export async function ensureFreshTokens(
  tokens: TikTokTokens,
  channel: TikTokChannel = "tiktok",
): Promise<{ tokens: TikTokTokens; changed: boolean }> {
  if (Date.now() < tokens.access_expires - 3600e3) {
    return { tokens, changed: false };
  }
  const d = await tokenCall(
    {
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token",
    },
    channel,
  );
  return {
    changed: true,
    tokens: {
      ...tokens,
      access_token: d.access_token,
      access_expires: d.access_token_expire_in * 1000,
      refresh_token: d.refresh_token,
      refresh_expires: d.refresh_token_expire_in * 1000,
    },
  };
}

async function tts(
  method: string,
  pathname: string,
  tokens: TikTokTokens,
  query: Record<string, string | number> = {},
  bodyObj?: Record<string, unknown>,
  channel: TikTokChannel = "tiktok",
) {
  const cfg = tiktokConfig(channel);
  const params: Record<string, string | number> = {
    app_key: cfg.appKey,
    timestamp: Math.floor(Date.now() / 1000),
    ...query,
  };
  if (pathname !== "/authorization/202309/shops") {
    if (!tokens.shop_cipher) {
      throw new Error("TikTok shop is missing. Reconnect this channel.");
    }
    params.shop_cipher = tokens.shop_cipher;
  }
  const body = bodyObj ? JSON.stringify(bodyObj) : "";
  params.sign = sign(pathname, params, body, cfg.appSecret);
  const url = cfg.api + pathname + "?" + new URLSearchParams(
    Object.fromEntries(
      Object.entries(params).map(([k, v]) => [k, String(v)]),
    ),
  );
  const res = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-tts-access-token": tokens.access_token,
    },
    body: body || undefined,
  });
  const json = (await res.json()) as {
    code: number;
    message?: string;
    data: unknown;
  };
  if (json.code !== 0) {
    throw new Error(`TikTok ${pathname}: ${json.code} ${json.message}`);
  }
  return json.data;
}

export function mapStatus(st: string | undefined): StreamOrder["status"] {
  if (st === "CANCELLED") return "failed";
  if (st === "UNPAID") return "pending";
  return "paid";
}

function payNum(pay: Record<string, unknown>, key: string) {
  return r2(parseFloat(String(pay[key] ?? 0)) || 0);
}

/**
 * Auction hammer / item price only.
 * Never total_amount, shipping, tax, or buyer-paid total.
 */
export function auctionSaleAmount(pay: Record<string, unknown>) {
  // Live-dashboard Sale price is the hammer / original item price.
  // sub_total can be lower after a platform discount; shipping/tax stay out.
  const original = payNum(pay, "original_total_product_price");
  if (original > 0) return original;
  const sale = payNum(pay, "sub_total");
  if (sale > 0) return sale;
  return 0;
}

export function orderParts(pay: Record<string, unknown>): OrderParts {
  const sale = auctionSaleAmount(pay);
  const shipping = payNum(pay, "shipping_fee");
  const tax = payNum(pay, "tax");
  const lines: OrderParts["lines"] = [];
  const add = (label: string, amount: number, flag: boolean) => {
    if (amount) lines.push({ label, amount, flag });
  };
  add("Shipping paid by buyer", shipping, false);
  add("Seller discount", payNum(pay, "seller_discount"), false);
  add("Platform discount", payNum(pay, "platform_discount"), false);
  add("Seller shipping discount", payNum(pay, "shipping_fee_seller_discount"), false);
  add("Platform shipping discount", payNum(pay, "shipping_fee_platform_discount"), false);
  add("Cofunded shipping discount", payNum(pay, "shipping_fee_cofunded_discount"), false);
  const orig = payNum(pay, "original_total_product_price");
  if (orig && orig !== sale) add("Original item price", orig, false);
  const origShip = payNum(pay, "original_shipping_fee");
  if (origShip && origShip !== shipping) add("Original shipping", origShip, false);
  if (tax) add("Tax, not kept", tax, false);
  const known = new Set([
    "currency",
    "sub_total",
    "shipping_fee",
    "seller_discount",
    "platform_discount",
    "tax",
    "total_amount",
    "original_total_product_price",
    "original_shipping_fee",
    "product_tax",
    "shipping_fee_tax",
    "item_insurance_tax",
    "shipping_fee_seller_discount",
    "shipping_fee_platform_discount",
    "shipping_fee_cofunded_discount",
  ]);
  for (const [k, v] of Object.entries(pay)) {
    if (known.has(k)) continue;
    const n = r2(parseFloat(String(v)) || 0);
    if (n) add(k.replace(/_/g, " "), n, true);
  }
  return { sale, lines, flag: lines.some((l) => l.flag) };
}

export async function fetchOrdersSince(
  tokens: TikTokTokens,
  sec: number,
  channel: TikTokChannel = "tiktok",
) {
  const detailed = await fetchOrdersSinceDetailed(tokens, sec, channel);
  return detailed.orders;
}

async function fetchOrderWindow(
  tokens: TikTokTokens,
  startSec: number,
  endSec: number | null,
  channel: TikTokChannel,
  timeField: "create_time" | "update_time" = "create_time",
) {
  const byId = new Map<string, TikTokRawOrder>();
  let page_token: string | undefined;
  let totalCount: number | null = null;
  let pages = 0;
  for (let i = 0; i < 80; i++) {
    const q: Record<string, string | number> = {
      page_size: 100,
      sort_field: timeField,
      sort_order: "ASC",
    };
    if (page_token) q.page_token = page_token;
    const data = (await tts(
      "POST",
      "/order/202309/orders/search",
      tokens,
      q,
      timeField === "update_time"
        ? endSec
          ? { update_time_ge: startSec, update_time_lt: endSec }
          : { update_time_ge: startSec }
        : endSec
          ? { create_time_ge: startSec, create_time_lt: endSec }
          : { create_time_ge: startSec },
      channel,
    )) as {
      orders?: Array<TikTokRawOrder & { order_id?: string }>;
      next_page_token?: string;
      total_count?: number;
    };
    pages += 1;
    if (typeof data.total_count === "number") totalCount = data.total_count;
    for (const order of data.orders || []) {
      const id = String(order.id || order.order_id || "");
      if (!id) continue;
      byId.set(id, { ...order, id });
    }
    if (!data.next_page_token) break;
    page_token = data.next_page_token;
  }
  return { orders: [...byId.values()], totalCount, pages };
}

export async function fetchOrdersSinceDetailed(
  tokens: TikTokTokens,
  sec: number,
  channel: TikTokChannel = "tiktok",
) {
  const now = Math.floor(Date.now() / 1000) + 1;
  const sliceSec = 2 * 60 * 60;
  const byId = new Map<string, TikTokRawOrder>();
  let pages = 0;
  let expected = 0;
  let complete = true;
  for (let start = sec; start < now; start += sliceSec) {
    const end = Math.min(start + sliceSec, now);
    const window = await fetchOrderWindow(tokens, start, end, channel);
    pages += window.pages;
    if (window.totalCount != null) {
      expected += window.totalCount;
      if (window.orders.length < window.totalCount) complete = false;
    }
    for (const order of window.orders) {
      if ((order.create_time || 0) >= sec) byId.set(order.id, order);
    }
  }
  return {
    orders: [...byId.values()],
    totalCount: complete ? byId.size : Math.max(expected, byId.size),
    pages,
  };
}

export function roundFor(rounds: Round[], created: number) {
  let current = rounds[0];
  for (const round of rounds) {
    if (round.start <= created) current = round;
  }
  return current?.id || "";
}

function lineItemText(items: TikTokLineItem[] | undefined) {
  if (!items?.length) return "";
  return items
    .map((item) =>
      [item.product_name, item.sku_name, item.seller_sku]
        .filter(Boolean)
        .join(" "),
    )
    .join(" · ");
}

function primaryLineItem(items: TikTokLineItem[] | undefined) {
  return items?.[0] || null;
}

function ensureBreakRound(
  rounds: Round[],
  breakNumber: number,
  created: number,
  productId: string | null,
  packPrices?: Record<string, number>,
): { rounds: Round[]; round: Round } {
  const existing = rounds.find((round) => round.breakNumber === breakNumber);
  if (!existing) {
    const previous =
      [...rounds]
        .reverse()
        .find((item) => item.costs.some((line) => line.preset && line.barcode)) ||
      [...rounds]
        .reverse()
        .find((item) => item.costs.some((line) => line.preset));
    const costs = copyCostLines(previous?.costs);
    const round: Round = {
      id: newId(),
      name: breakLabel(breakNumber),
      start: created,
      packs: 0,
      ppp: 0,
      costs,
      breakNumber,
      productId,
      duplicate: false,
      duplicateNote: null,
    };
    return { rounds: [...rounds, round], round };
  }

  if (productId && !existing.productId) {
    const round: Round = { ...existing, productId };
    return {
      rounds: rounds.map((item) => (item.id === round.id ? round : item)),
      round,
    };
  }

  return { rounds, round: existing };
}

/**
 * Only flag a break # when it comes back on a *different* listing after the
 * stream has already moved on to a higher #. Mid-break listing edits while
 * that # is still current are ignored (those were flooding false DUP flags).
 */
function applyDuplicateFlags(
  orders: Record<string, IngestOrder>,
  rounds: Round[],
): { orders: Record<string, IngestOrder>; rounds: Round[]; changed: boolean } {
  let changed = false;
  const clearedOrders: Record<string, IngestOrder> = {};
  for (const [id, order] of Object.entries(orders)) {
    if (order.duplicate) {
      clearedOrders[id] = { ...order, duplicate: false };
      changed = true;
    } else {
      clearedOrders[id] = order;
    }
  }
  let nextRounds = rounds.map((round) => {
    if (!round.duplicate && !round.duplicateNote) return round;
    changed = true;
    return { ...round, duplicate: false, duplicateNote: null };
  });

  const chronological = Object.values(clearedOrders)
    .filter(
      (order) =>
        !order.giveaway &&
        !isOtherOrder(order) &&
        order.breakNumber != null,
    )
    .sort((a, b) => a.created - b.created);

  const canonical = new Map<number, string>();
  let maxBreak = 0;
  for (const order of chronological) {
    const n = order.breakNumber!;
    if (n >= maxBreak) {
      maxBreak = n;
      if (order.productId && !canonical.has(n)) {
        canonical.set(n, order.productId);
      }
    }
  }

  const flagged = new Map<number, string>();
  maxBreak = 0;
  for (const order of chronological) {
    const n = order.breakNumber!;
    if (n > maxBreak) maxBreak = n;
    if (!(n < maxBreak && order.productId)) continue;
    const canon = canonical.get(n);
    if (!canon || order.productId === canon) continue;
    if (!flagged.has(n)) {
      flagged.set(
        n,
        `Break ${breakLabel(n)} reused on a different listing after higher #s — check for an accidental duplicate #.`,
      );
    }
    if (!order.duplicate) {
      clearedOrders[order.id] = { ...order, duplicate: true };
      changed = true;
    }
  }

  if (flagged.size > 0) {
    nextRounds = nextRounds.map((round) => {
      if (round.breakNumber == null || !flagged.has(round.breakNumber)) {
        return round;
      }
      const note = flagged.get(round.breakNumber)!;
      if (round.duplicate && round.duplicateNote === note) return round;
      changed = true;
      return { ...round, duplicate: true, duplicateNote: note };
    });
  }

  return { orders: clearedOrders, rounds: nextRounds, changed };
}

function nearestBreakRoundId(rounds: Round[], created: number) {
  const breaks = rounds
    .filter((round) => round.breakNumber != null)
    .sort((a, b) => a.start - b.start);
  if (breaks.length === 0) return null;
  let best = breaks[0];
  for (const round of breaks) {
    if (round.start <= created) best = round;
  }
  return best.id;
}

/** Drop TikTok orders that were not in this shop's complete fetch. Manual sales stay. */
export function dropForeignShopOrders<T extends { manual?: boolean; created: number }>(
  orders: Record<string, T>,
  keepIds: Set<string>,
  cutoff: number,
): { orders: Record<string, T>; changed: boolean } {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [id, order] of Object.entries(orders)) {
    if (order.manual || order.created < cutoff || keepIds.has(id)) {
      next[id] = order;
      continue;
    }
    changed = true;
  }
  return { orders: changed ? next : orders, changed };
}

export function ingestOrders(
  stream: BreakStream,
  list: TikTokRawOrder[],
): {
  orders: Record<string, IngestOrder>;
  rounds: Round[];
  changed: boolean;
} {
  let orders: Record<string, IngestOrder> = { ...stream.orders };
  let rounds = stream.rounds.slice();
  let changed = false;

  const sorted = list.slice().sort((a, b) => {
    return (a.create_time || 0) - (b.create_time || 0);
  });

  for (const raw of sorted) {
    const pay = (raw.payment || {}) as Record<string, unknown>;
    // Spins / P/L use auction sale only — shipping/tax never enter amount.
    const amount = auctionSaleAmount(pay);
    const parts = orderParts(pay);
    const created = (raw.create_time || 0) * 1000;
    const status = mapStatus(raw.status);
    const buyer =
      raw.recipient_address?.name ||
      raw.buyer_email ||
      ("buyer " + String(raw.user_id || "").slice(-4));
    const line = primaryLineItem(raw.line_items);
    const productName = lineItemText(raw.line_items) || null;
    const productId = line?.product_id != null ? String(line.product_id) : null;
    const giveaway = isGiveawayTitle(productName || "");
    const otherOrder = isOtherOrder({
      giveaway,
      productName,
      breakNumber: parseBreakNumber(productName || ""),
    });
    // Giveaways and shop orders shouldn't create break rounds from titles.
    const breakNumber =
      giveaway || otherOrder ? null : parseBreakNumber(productName || "");
    const existing = orders[raw.id];
    const partsJson = JSON.stringify(parts);

    let roundId = existing?.roundId || roundFor(rounds, created);

    if (breakNumber != null) {
      const ensured = ensureBreakRound(
        rounds,
        breakNumber,
        created,
        productId,
        stream.packPrices,
      );
      rounds = ensured.rounds;
      roundId = ensured.round.id;
    }

    if (!existing) {
      orders[raw.id] = {
        id: raw.id,
        buyer,
        amount,
        status,
        raw_status: raw.status,
        created,
        roundId,
        parts,
        breakNumber,
        productName,
        productId,
        duplicate: false,
        giveaway,
      };
      changed = true;
    } else {
      const next: IngestOrder = {
        ...existing,
        status,
        raw_status: raw.status,
        amount,
        parts,
        breakNumber:
          giveaway || otherOrder
            ? null
            : (breakNumber ?? existing.breakNumber),
        productName: productName ?? existing.productName,
        productId: productId ?? existing.productId,
        roundId: breakNumber != null ? roundId : existing.roundId,
        duplicate: false,
        giveaway,
      };
      if (
        existing.status !== next.status ||
        existing.amount !== next.amount ||
        existing.roundId !== next.roundId ||
        existing.breakNumber !== next.breakNumber ||
        existing.productName !== next.productName ||
        existing.productId !== next.productId ||
        !!existing.duplicate !== !!next.duplicate ||
        !!existing.giveaway !== !!next.giveaway ||
        JSON.stringify(existing.parts) !== partsJson
      ) {
        orders[raw.id] = next;
        changed = true;
      }
    }
  }

  const duped = applyDuplicateFlags(orders, rounds);
  orders = duped.orders;
  rounds = duped.rounds;
  if (duped.changed) changed = true;

  // Drop placeholder "Round 1" once real # breaks exist; park orphans on nearest #.
  const hasBreakRounds = rounds.some((round) => round.breakNumber != null);
  if (hasBreakRounds) {
    const keep = new Set(
      rounds.filter((round) => round.breakNumber != null).map((round) => round.id),
    );
    const dropIds = rounds
      .filter((round) => round.breakNumber == null)
      .map((round) => round.id);

    if (dropIds.length > 0) {
      for (const order of Object.values(orders)) {
        if (!dropIds.includes(order.roundId)) continue;
        const nextId = nearestBreakRoundId(rounds, order.created);
        if (!nextId || nextId === order.roundId) continue;
        orders[order.id] = { ...order, roundId: nextId };
        changed = true;
      }
      // Manual sales on the placeholder move to nearest break too.
      rounds = rounds.filter((round) => keep.has(round.id));
      changed = true;
    }
  }

  return { orders, rounds, changed };
}

export function authorizeUrl(state: string, channel: TikTokChannel = "tiktok") {
  const cfg = tiktokConfig(channel);
  return (
    cfg.authorize +
    "?service_id=" +
    encodeURIComponent(cfg.serviceId) +
    "&state=" +
    encodeURIComponent(state)
  );
}
