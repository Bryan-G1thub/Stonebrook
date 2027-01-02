import { NextRequest, NextResponse } from "next/server";
import { adminConfigured, verifyFirebaseIdToken } from "@/tiktok/admin";
import {
  findLiveAuctionStream,
  getAuctionStream,
  pollLiveAuctionStream,
} from "@/tiktok/auctionStreamer";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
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
    const { id } = await params;
    const live = await findLiveAuctionStream();
    if (live?.id === id) {
      try {
        await pollLiveAuctionStream();
      } catch (error) {
        console.error("[turbo/auction-streams/id] poll", error);
      }
    }
    const stream = await getAuctionStream(id);
    if (!stream) {
      return NextResponse.json({ error: "Stream not found." }, { status: 404 });
    }
    return NextResponse.json({ stream });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
