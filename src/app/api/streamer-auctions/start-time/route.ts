import { NextRequest, NextResponse } from "next/server";
import {
  auctionStreamerKeyConfigured,
  auctionStreamerKeyOk,
  pollLiveAuctionStream,
  setAuctionStreamStart,
} from "@/tiktok/auctionStreamer";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    if (!auctionStreamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const body = (await req.json()) as { key?: string; startedAt?: number };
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
    if (typeof body.startedAt !== "number") {
      return NextResponse.json({ error: "Check the start time." }, { status: 400 });
    }
    await setAuctionStreamStart(body.startedAt);
    try {
      await pollLiveAuctionStream();
    } catch (error) {
      console.error("[streamer-auctions/start-time] poll", error);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer-auctions/start-time]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
