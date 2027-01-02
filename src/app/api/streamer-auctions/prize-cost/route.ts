import { NextRequest, NextResponse } from "next/server";
import {
  auctionStreamerKeyConfigured,
  auctionStreamerKeyOk,
  setAuctionPrizeCost,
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
    const body = (await req.json()) as {
      key?: string;
      roundId?: string;
      cost?: number;
    };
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
    if (typeof body.roundId !== "string" || typeof body.cost !== "number") {
      return NextResponse.json({ error: "Enter the prize cost." }, { status: 400 });
    }
    const prizeCosts = await setAuctionPrizeCost(body.roundId, body.cost);
    return NextResponse.json({ ok: true, prizeCosts });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer-auctions/prize-cost]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
