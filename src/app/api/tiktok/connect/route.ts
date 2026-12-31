import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { authorizeUrl } from "@/tiktok/client";
import { parseTikTokChannel, tiktokConfigured } from "@/tiktok/config";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const channel = parseTikTokChannel(req.nextUrl.searchParams.get("channel"));
  if (!tiktokConfigured(channel)) {
    return NextResponse.json(
      {
        error:
          channel === "tiktok2"
            ? "Second TikTok env not set. Add TTS2_APP_KEY, TTS2_APP_SECRET, TTS2_SERVICE_ID."
            : "TikTok env not set. Add TTS_APP_KEY, TTS_APP_SECRET, TTS_SERVICE_ID.",
      },
      { status: 500 },
    );
  }
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(authorizeUrl(state, channel));
  res.cookies.set("tts_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  res.cookies.set("tts_oauth_channel", channel, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
}
