import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { authorizeUrl } from "@/tiktok/client";
import { tiktokConfigured } from "@/tiktok/config";

export const runtime = "nodejs";

export async function GET() {
  if (!tiktokConfigured()) {
    return NextResponse.json(
      {
        error:
          "TikTok env not set. Add TTS_APP_KEY, TTS_APP_SECRET, TTS_SERVICE_ID.",
      },
      { status: 500 },
    );
  }
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(authorizeUrl(state));
  res.cookies.set("tts_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
}
