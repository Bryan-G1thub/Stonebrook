import { NextRequest, NextResponse } from "next/server";
import {
  streamerKeyConfigured,
  streamerKeyOk,
} from "@/tiktok/streamer";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    if (!streamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const body = (await req.json()) as {
      key?: string;
      startedAt?: number;
      hostId?: string;
    };
    const key = body.key || req.headers.get("x-streamer-key");
    if (!streamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const { adminConfigured } = await import("@/tiktok/admin");
    if (!adminConfigured()) {
      return NextResponse.json(
        { error: "Firebase Admin not configured" },
        { status: 503 },
      );
    }
    const { requireStreamHost } = await import("@/tiktok/streamHostsAdmin");
    const host = await requireStreamHost(body.hostId);
    const { adminStartStream } = await import("@/tiktok/store");
    const stream = await adminStartStream(body.startedAt, host);
    try {
      const { runTikTokPoll } = await import("@/tiktok/poll");
      await runTikTokPoll();
    } catch (error) {
      console.error("[streamer/start] poll", error);
    }
    return NextResponse.json({ ok: true, streamId: stream.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/start]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
