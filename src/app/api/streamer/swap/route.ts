import { NextRequest, NextResponse } from "next/server";
import { streamerKeyConfigured, streamerKeyOk } from "@/tiktok/streamer";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    if (!streamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const body = (await req.json()) as { key?: string; hostId?: string };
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
    const { swapMainHost } = await import("@/tiktok/store");
    const hostShifts = await swapMainHost(host);
    return NextResponse.json({ ok: true, hostShifts, host });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/swap]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
