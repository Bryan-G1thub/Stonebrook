import { NextRequest, NextResponse } from "next/server";
import { exchangeAuthCode } from "@/tiktok/client";
import { adminConfigured } from "@/tiktok/admin";
import { saveTikTokTokens } from "@/tiktok/store";
import { tiktokConfigured } from "@/tiktok/config";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const fail = (msg: string) =>
    NextResponse.redirect(
      `${origin}/dash/streams?tiktok=error&msg=${encodeURIComponent(msg)}`,
    );

  if (!tiktokConfigured()) return fail("TikTok env not configured");
  if (!adminConfigured()) return fail("Firebase Admin not configured");

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const cookieState = req.cookies.get("tts_oauth_state")?.value;

  if (!code) return fail("Missing auth code");
  if (!state || !cookieState || state !== cookieState) {
    return fail("Invalid OAuth state");
  }

  try {
    const tokens = await exchangeAuthCode(code);
    await saveTikTokTokens(tokens);
    const res = NextResponse.redirect(`${origin}/dash/streams?tiktok=connected`);
    res.cookies.set("tts_oauth_state", "", { path: "/", maxAge: 0 });
    return res;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connect failed";
    return fail(message);
  }
}
