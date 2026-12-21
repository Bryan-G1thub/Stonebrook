import { NextRequest, NextResponse } from "next/server";
import { adminConfigured, verifyFirebaseIdToken } from "@/tiktok/admin";
import { streamerKeyConfigured } from "@/tiktok/streamer";

export const runtime = "nodejs";

/** Team dash only: returns the passwordless streamer URL (key stays server-side). */
export async function GET(req: NextRequest) {
  try {
    if (!streamerKeyConfigured()) {
      return NextResponse.json({
        configured: false,
        url: null,
      });
    }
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

    const key = process.env.STREAMER_KEY!.trim();
    const origin = req.nextUrl.origin;
    return NextResponse.json({
      configured: true,
      url: `${origin}/streamer?key=${encodeURIComponent(key)}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
