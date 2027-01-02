import { NextRequest, NextResponse } from "next/server";
import { tiktokConfigured } from "@/tiktok/config";

export const runtime = "nodejs";
export const maxDuration = 60;

async function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const bearer =
    auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";

  if (secret) {
    if (auth === `Bearer ${secret}`) return true;
    if (req.nextUrl.searchParams.get("secret") === secret) return true;
  }

  if (bearer) {
    try {
      const { adminConfigured, verifyFirebaseIdToken } = await import(
        "@/tiktok/admin"
      );
      if (!adminConfigured()) return false;
      await verifyFirebaseIdToken(bearer);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await authorized(req))) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    if (!tiktokConfigured() && !tiktokConfigured("tiktok2")) {
      return NextResponse.json(
        { error: "TikTok env not configured" },
        { status: 500 },
      );
    }

    const { adminConfigured } = await import("@/tiktok/admin");
    if (!adminConfigured()) {
      return NextResponse.json(
        { error: "Firebase Admin not configured" },
        { status: 500 },
      );
    }

    const { runTikTokPoll, runTikTok2Poll } = await import("@/tiktok/poll");
    const [mainSettled, secondSettled] = await Promise.allSettled([
      tiktokConfigured()
        ? runTikTokPoll()
        : Promise.resolve({
            ok: true,
            skipped: true,
            reason: "main-not-configured" as const,
          }),
      tiktokConfigured("tiktok2")
        ? runTikTok2Poll()
        : Promise.resolve(null),
    ]);
    if (mainSettled.status === "rejected") {
      throw mainSettled.reason;
    }
    const second =
      secondSettled.status === "fulfilled"
        ? secondSettled.value
        : {
            ok: false,
            error:
              secondSettled.reason instanceof Error
                ? secondSettled.reason.message
                : "tiktok2 poll failed",
          };
    try {
      const { findLiveAuctionStream, pollLiveAuctionStream } = await import(
        "@/tiktok/auctionStreamer"
      );
      if (await findLiveAuctionStream()) await pollLiveAuctionStream();
    } catch (error) {
      console.error("[tiktok/poll] auctions stream", error);
    }
    return NextResponse.json({ ...mainSettled.value, second });
  } catch (error) {
    const message = error instanceof Error ? error.message : "poll failed";
    console.error("[tiktok/poll]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
