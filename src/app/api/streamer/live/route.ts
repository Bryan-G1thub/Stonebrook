import { NextRequest, NextResponse } from "next/server";
import {
  getLiveStreamerView,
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

    const view = await getLiveStreamerView();
    if (!view) {
      return NextResponse.json({ live: false, stream: null });
    }
    return NextResponse.json({ live: true, stream: view });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/live]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
