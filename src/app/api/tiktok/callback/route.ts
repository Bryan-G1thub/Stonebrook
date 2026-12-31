import { NextRequest, NextResponse } from "next/server";
import { exchangeAuthCode } from "@/tiktok/client";
import { tiktokConfigured } from "@/tiktok/config";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const fail = (msg: string) =>
    NextResponse.redirect(
      `${origin}/turbo/streams?tiktok=error&msg=${encodeURIComponent(msg.slice(0, 180))}`,
    );

  try {
    if (!tiktokConfigured()) return fail("TikTok env not configured");

    // Dynamic import so a firebase-admin bundle failure becomes a redirect, not a raw 500.
    const { adminConfigured } = await import("@/tiktok/admin");
    const { saveTikTokTokens } = await import("@/tiktok/store");

    if (!adminConfigured()) {
      return fail(
        "Firebase Admin JSON invalid or missing. Re-paste FIREBASE_ADMIN_JSON in Vercel.",
      );
    }

    const code =
      req.nextUrl.searchParams.get("code") ||
      req.nextUrl.searchParams.get("auth_code");
    const state = req.nextUrl.searchParams.get("state");
    const cookieState = req.cookies.get("tts_oauth_state")?.value;

    if (!code) return fail("Missing auth code from TikTok");
    if (!state || !cookieState || state !== cookieState) {
      return fail(
        "OAuth state mismatch. Click Connect TikTok again from the dash (don't reuse an old Install link).",
      );
    }

    const tokens = await exchangeAuthCode(code);
    await saveTikTokTokens(tokens);
    const res = NextResponse.redirect(`${origin}/turbo/streams?tiktok=connected`);
    res.cookies.set("tts_oauth_state", "", { path: "/", maxAge: 0 });
    return res;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connect failed";
    console.error("[tiktok/callback]", message);
    return fail(message);
  }
}
