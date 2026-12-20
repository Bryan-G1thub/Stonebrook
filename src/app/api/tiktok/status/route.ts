import { NextResponse } from "next/server";
import { adminConfigured } from "@/tiktok/admin";
import { tiktokConfigured } from "@/tiktok/config";
import { getPollStatus } from "@/tiktok/store";

export const runtime = "nodejs";

export async function GET() {
  if (!tiktokConfigured() || !adminConfigured()) {
    return NextResponse.json({
      connected: false,
      shopName: null,
      lastPollAt: null,
      lastPollOk: null,
      lastPollMsg: !tiktokConfigured()
        ? "TikTok env missing"
        : "Firebase Admin missing",
      configured: false,
    });
  }
  try {
    const status = await getPollStatus();
    return NextResponse.json({ ...status, configured: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "status failed";
    return NextResponse.json(
      {
        connected: false,
        shopName: null,
        lastPollAt: null,
        lastPollOk: false,
        lastPollMsg: message,
        configured: true,
      },
      { status: 500 },
    );
  }
}
