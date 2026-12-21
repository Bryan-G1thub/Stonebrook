import { NextRequest, NextResponse } from "next/server";
import { PRESET_COSTS } from "@/dash/streamTypes";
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
    for (const name of PRESET_COSTS) {
      const raw = body.packs?.[name];
      const qty = Math.max(0, Math.floor(Number(raw) || 0));
      packs[name] = qty;
    }

    const stream = await setLiveBreakPacks(body.roundId, packs);
    return NextResponse.json({ ok: true, stream });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/cost]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
