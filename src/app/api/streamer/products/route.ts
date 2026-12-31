import { NextRequest, NextResponse } from "next/server";
import {
  listStreamerProducts,
  streamerKeyConfigured,
  streamerKeyOk,
} from "@/tiktok/streamer";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    if (!streamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const key =
      req.nextUrl.searchParams.get("key") ||
      req.headers.get("x-streamer-key");
    if (!streamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const products = await listStreamerProducts();
    return NextResponse.json({ products });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/products]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
