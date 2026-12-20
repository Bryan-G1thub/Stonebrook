import { NextRequest, NextResponse } from "next/server";
import { adminConfigured } from "@/tiktok/admin";
import { tiktokConfigured } from "@/tiktok/config";
import { runTikTokPoll } from "@/tiktok/poll";

export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get("authorization");
  if (auth === `Bearer ${secret}`) return true;
  if (req.nextUrl.searchParams.get("secret") === secret) return true;
  return false;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!tiktokConfigured()) {
    return NextResponse.json(
      { error: "TikTok env not configured" },
      { status: 500 },
    );
  }
  if (!adminConfigured()) {
    return NextResponse.json(
      { error: "Firebase Admin not configured" },
      { status: 500 },
    );
  }

  try {
    const result = await runTikTokPoll();
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "poll failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
