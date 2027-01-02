import { NextRequest, NextResponse } from "next/server";
import { streamerKeyConfigured, streamerKeyOk } from "@/tiktok/streamer";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    if (!streamerKeyConfigured()) {
      return NextResponse.json(
        { error: "Streamer key not configured" },
        { status: 503 },
      );
    }
    const body = (await req.json()) as { key?: string; name?: string };
    const key = body.key || req.headers.get("x-streamer-key");
    if (!streamerKeyOk(key)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const { adminConfigured } = await import("@/tiktok/admin");
    if (!adminConfigured()) {
      return NextResponse.json(
        { error: "Firebase Admin not configured" },
        { status: 503 },
      );
    }
    const { addStreamHost, listStreamHosts } = await import(
      "@/tiktok/streamHostsAdmin"
    );
    const host = await addStreamHost(body.name || "");
    return NextResponse.json({ ok: true, host, hosts: await listStreamHosts() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    console.error("[streamer/hosts]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
