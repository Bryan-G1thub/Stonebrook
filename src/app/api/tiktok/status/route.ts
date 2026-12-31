import { NextResponse } from "next/server";
import { tiktokConfigured } from "@/tiktok/config";

export const runtime = "nodejs";

export async function GET() {
  try {
    if (!tiktokConfigured()) {
      return NextResponse.json({
        connected: false,
        shopName: null,
        lastPollAt: null,
        lastPollOk: null,
        lastPollMsg: "TikTok env missing",
        configured: false,
      });
    }

    const { adminConfigured } = await import("@/tiktok/admin");
    if (!adminConfigured()) {
      return NextResponse.json({
        connected: false,
        shopName: null,
        lastPollAt: null,
        lastPollOk: null,
        lastPollMsg: "Firebase Admin missing",
        configured: false,
      });
    }

    const { getPollStatus, getTikTok2Status } = await import("@/tiktok/store");
    const [status, second] = await Promise.all([
      getPollStatus(),
      getTikTok2Status(),
    ]);
    return NextResponse.json({
      ...status,
      configured: true,
      second: {
        ...second,
        configured: tiktokConfigured("tiktok2"),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "status failed";
    console.error("[tiktok/status]", message);
    return NextResponse.json(
      {
        connected: false,
        shopName: null,
        lastPollAt: null,
        lastPollOk: false,
        lastPollMsg: message,
        configured: false,
      },
      { status: 200 },
    );
  }
}
