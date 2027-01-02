import { NextRequest, NextResponse } from "next/server";
import {
  setLiveBreakProduct,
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
      barcode?: string;
      costId?: string;
      action?: "add" | "remove";
    };
    const key = body.key || req.headers.get("x-streamer-key");
    if (!streamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    if (!body.roundId || (body.action !== "add" && body.action !== "remove")) {
      return NextResponse.json({ error: "roundId and action required" }, { status: 400 });
    }
    const stream = await setLiveBreakProduct({
      roundId: body.roundId,
      barcode: body.barcode,
      costId: body.costId,
      action: body.action,
      streamId: body.streamId,
    });
    return NextResponse.json({ ok: true, stream });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/break-product]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
