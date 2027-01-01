import { NextRequest, NextResponse } from "next/server";
import {
  auctionStreamerKeyConfigured,
  auctionStreamerKeyOk,
  endAuctionStream,
} from "@/tiktok/auctionStreamer";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    if (!auctionStreamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const body = (await req.json()) as { key?: string };
    const key = body.key || req.headers.get("x-streamer-key");
    if (!auctionStreamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const { adminConfigured } = await import("@/tiktok/admin");
    if (!adminConfigured()) {
      return NextResponse.json(
        { error: "Firebase Admin not configured" },
        { status: 503 },
      );
    }
    const end = await endAuctionStream();
    return NextResponse.json({ ok: true, end });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer-auctions/end]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
