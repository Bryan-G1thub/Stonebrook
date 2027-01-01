import { NextRequest, NextResponse } from "next/server";
import {
  auctionStreamerKeyConfigured,
  auctionStreamerKeyOk,
  findLiveAuctionStream,
  getAuctionStreamerHub,
  pollLiveAuctionStream,
} from "@/tiktok/auctionStreamer";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    if (!auctionStreamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const key =
      req.nextUrl.searchParams.get("key") ||
      req.headers.get("x-streamer-key");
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

    const live = await findLiveAuctionStream();
    if (live) {
      if (!live.lastPollAt || Date.now() - live.lastPollAt > 8_000) {
        try {
          const polled = await pollLiveAuctionStream();
          return NextResponse.json(polled);
        } catch (error) {
          console.error("[streamer-auctions/live] poll", error);
        }
      }
    }

    return NextResponse.json(await getAuctionStreamerHub());
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer-auctions/live]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
