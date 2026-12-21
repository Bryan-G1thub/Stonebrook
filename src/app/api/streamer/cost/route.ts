import { NextRequest, NextResponse } from "next/server";
import {
  setLiveBreakCost,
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
      roundId?: string;
      amount?: number | string;
    };
    const key = body.key || req.headers.get("x-streamer-key");
    if (!streamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    if (!body.roundId) {
      return NextResponse.json({ error: "roundId required" }, { status: 400 });
    }
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return NextResponse.json({ error: "bad amount" }, { status: 400 });
    }

    const stream = await setLiveBreakCost(body.roundId, amount);
    return NextResponse.json({ ok: true, stream });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/cost]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
