import { NextRequest, NextResponse } from "next/server";
import { adminConfigured, verifyFirebaseIdToken } from "@/tiktok/admin";
import {
  findLiveAuctionStream,
  pollLiveAuctionStream,
  publishAuctionCal,
} from "@/tiktok/auctionStreamer";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    if (!adminConfigured()) {
      return NextResponse.json(
        { error: "Firebase Admin not configured" },
        { status: 503 },
      );
    }
    const auth = req.headers.get("authorization");
    const token =
      auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
    if (!token) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    await verifyFirebaseIdToken(token);
    const live = await findLiveAuctionStream();
    if (live) {
      try {
        await pollLiveAuctionStream();
      } catch (error) {
        console.error("[turbo/auction-streams] poll", error);
      }
    }
    const streams = await publishAuctionCal();
    return NextResponse.json({ streams });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
