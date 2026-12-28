import { NextRequest, NextResponse } from "next/server";
import {
  getStreamerHub,
  streamerKeyConfigured,
  streamerKeyOk,
} from "@/tiktok/streamer";

export const runtime = "nodejs";
export const maxDuration = 60;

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

    const { adminConfigured } = await import("@/tiktok/admin");
    if (adminConfigured()) {
      const { settleIdleStream } = await import("@/tiktok/poll");
      await settleIdleStream();
    }

    const hub = await getStreamerHub();
    return NextResponse.json(hub);
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/live]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
