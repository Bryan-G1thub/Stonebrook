import { createHmac } from "crypto";
import type { BreakStream, Round, StreamOrder } from "@/dash/streamTypes";
import { tiktokConfig } from "./config";
import type {
  IngestOrder,
  OrderParts,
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

async function tokenCall(params: Record<string, string>) {
  const cfg = tiktokConfig();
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

export async function exchangeAuthCode(code: string): Promise<TikTokTokens> {
  const d = await tokenCall({
    auth_code: code,
    grant_type: "authorized_code",
  });
  let tokens: TikTokTokens = {
    access_token: d.access_token,
    access_expires: d.access_token_expire_in * 1000,
    refresh_token: d.refresh_token,
    refresh_expires: d.refresh_token_expire_in * 1000,
    seller: d.seller_name,
  };
  const shops = (await tts("GET", "/authorization/202309/shops", tokens)) as {
    shops?: { cipher: string; name: string }[];
  };
  const shop = (shops.shops || [])[0];
  if (!shop) throw new Error("No shop authorized for this app");
  tokens = {
    ...tokens,
    shop_cipher: shop.cipher,
    shop_name: shop.name,
  };
  return tokens;
}

export async function ensureFreshTokens(
  tokens: TikTokTokens,
): Promise<{ tokens: TikTokTokens; changed: boolean }> {
  if (Date.now() < tokens.access_expires - 3600e3) {
    return { tokens, changed: false };
  }
  const d = await tokenCall({
    refresh_token: tokens.refresh_token,
    grant_type: "refresh_token",
  });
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
) {
  const cfg = tiktokConfig();
  const params: Record<string, string | number> = {
    app_key: cfg.appKey,
    timestamp: Math.floor(Date.now() / 1000),
    ...query,
  };
  if (tokens.shop_cipher && pathname !== "/authorization/202309/shops") {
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

export function orderParts(pay: Record<string, unknown>): OrderParts {
  const sale = payNum(pay, "sub_total");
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

export async function fetchOrdersSince(tokens: TikTokTokens, sec: number) {
  const out: TikTokRawOrder[] = [];
  let page_token: string | undefined;
  for (let i = 0; i < 20; i++) {
    const q: Record<string, string | number> = {
      page_size: 100,
      sort_field: "create_time",
      sort_order: "ASC",
    };
    if (page_token) q.page_token = page_token;
    const data = (await tts(
      "POST",
      "/order/202309/orders/search",
      tokens,
      q,
      { create_time_ge: sec },
    )) as { orders?: TikTokRawOrder[]; next_page_token?: string };
    out.push(...(data.orders || []));
    if (!data.next_page_token) break;
    page_token = data.next_page_token;
  }
  return out;
}

export function roundFor(rounds: Round[], created: number) {
  let current = rounds[0];
  for (const round of rounds) {
    if (round.start <= created) current = round;
  }
  return current?.id || "";
}

export function ingestOrders(
  stream: BreakStream,
  list: TikTokRawOrder[],
): { orders: Record<string, IngestOrder>; changed: boolean } {
  const cfg = tiktokConfig();
  const orders: Record<string, IngestOrder> = { ...stream.orders };
  let changed = false;

  for (const raw of list) {
    const pay = (raw.payment || {}) as Record<string, unknown>;
    const amount = r2(
      parseFloat(
        String(pay[cfg.amountField] ?? pay.total_amount ?? 0),
      ) || 0,
    );
    const parts = orderParts(pay);
    const created = (raw.create_time || 0) * 1000;
    const status = mapStatus(raw.status);
    const buyer =
      raw.recipient_address?.name ||
      raw.buyer_email ||
      ("buyer " + String(raw.user_id || "").slice(-4));
    const existing = orders[raw.id];
    const partsJson = JSON.stringify(parts);

    if (!existing) {
      orders[raw.id] = {
        id: raw.id,
        buyer,
        amount,
        status,
        raw_status: raw.status,
        created,
        roundId: roundFor(stream.rounds, created),
        parts,
      };
      changed = true;
    } else if (
      existing.status !== status ||
      existing.amount !== amount ||
      JSON.stringify(existing.parts) !== partsJson
    ) {
      orders[raw.id] = {
        ...existing,
        status,
        raw_status: raw.status,
        amount,
        parts,
      };
      changed = true;
    }
  }

  return { orders, changed };
}

export function authorizeUrl(state: string) {
  const cfg = tiktokConfig();
  return (
    cfg.authorize +
    "?service_id=" +
    encodeURIComponent(cfg.serviceId) +
    "&state=" +
    encodeURIComponent(state)
  );
}
