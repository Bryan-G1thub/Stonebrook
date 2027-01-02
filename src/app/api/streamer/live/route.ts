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
      const { findLiveStream, getPollStatus } = await import("@/tiktok/store");
      const { runTikTokPoll, settleIdleStream } = await import("@/tiktok/poll");
      const liveStream = await findLiveStream();
      if (liveStream) {
        const status = await getPollStatus();
        if (!status.lastPollAt || Date.now() - status.lastPollAt > 8_000) {
          try {
            await runTikTokPoll();
          } catch (error) {
            console.error("[streamer/live] poll", error);
          }
        }
      } else {
        await settleIdleStream();
      }
    }

    const hostId = req.nextUrl.searchParams.get("host");
    const hub = await getStreamerHub(hostId);
    return NextResponse.json(hub);
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/live]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
