import { NextRequest, NextResponse } from "next/server";
import {
  scoreTcgMatch,
  tcgImageUrl,
  tcgSearchQuery,
} from "@/turbo-inventory/tcg";

export const runtime = "nodejs";

type TcgHit = {
  productId?: number;
  productName?: string;
};

const cache = new Map<string, { imageUrl: string | null; productName: string | null }>();

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("q")?.trim() || "";
  const query = tcgSearchQuery(raw);
  if (query.length < 2) {
    return NextResponse.json({ imageUrl: null, productName: null, query });
  }

  const cached = cache.get(query.toLowerCase());
  if (cached) return NextResponse.json({ ...cached, query });

  try {
    const result = await searchTcgPlayer(query);
    cache.set(query.toLowerCase(), result);
    if (cache.size > 400) {
      const first = cache.keys().next().value;
      if (first) cache.delete(first);
    }
    return NextResponse.json({ ...result, query });
  } catch {
    return NextResponse.json({
      imageUrl: null,
      productName: null,
      query,
    });
  }
}

async function searchTcgPlayer(query: string) {
  const url =
    "https://mp-search-api.tcgplayer.com/v1/search/request?q=" +
    encodeURIComponent(query) +
    "&isList=false";

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://www.tcgplayer.com",
      referer: "https://www.tcgplayer.com/",
      accept: "application/json",
    },
    body: JSON.stringify({
      algorithm: "sales_dismax",
      from: 0,
      size: 12,
      filters: {
        term: { productLineName: ["pokemon"] },
        range: {},
        match: {},
      },
      listingSearch: {
        context: { cart: {} },
        filters: {
          term: { sellerStatus: "Live", channelId: 0 },
          range: { quantity: { gte: 1 } },
          exclude: { channelExclusion: 0 },
        },
      },
      context: { cart: {}, shippingCountry: "US" },
      settings: { useFuzzySearch: true },
      sort: {},
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    return { imageUrl: null, productName: null };
  }

  const data = (await response.json()) as {
    results?: { results?: TcgHit[] }[];
  };
  const hits = data.results?.[0]?.results || [];
  if (hits.length === 0) return { imageUrl: null, productName: null };

  let best: TcgHit | null = null;
  let bestScore = -Infinity;
  for (const hit of hits) {
    if (!hit.productId || !hit.productName) continue;
    const score = scoreTcgMatch(query, hit.productName);
    if (score > bestScore) {
      bestScore = score;
      best = hit;
    }
  }

  if (!best?.productId || bestScore < 8) {
    return { imageUrl: null, productName: null };
  }

  return {
    imageUrl: tcgImageUrl(best.productId),
    productName: best.productName || null,
  };
}
