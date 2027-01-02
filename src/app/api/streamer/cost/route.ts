import { NextRequest, NextResponse } from "next/server";
import {
  setLiveBreakPacks,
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
      streamId?: string;
      roundId?: string;
      packs?: Record<string, number | string>;
    };
    const key = body.key || req.headers.get("x-streamer-key");
    if (!streamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    if (!body.roundId) {
      return NextResponse.json({ error: "roundId required" }, { status: 400 });
    }

    const packs: Record<string, number> = {};
    if (body.packs && typeof body.packs === "object") {
      for (const [name, raw] of Object.entries(body.packs)) {
        packs[name] = Math.max(0, Math.floor(Number(raw) || 0));
      }
    }

    const stream = await setLiveBreakPacks(body.roundId, packs, body.streamId);
    return NextResponse.json({ ok: true, stream });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/cost]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
