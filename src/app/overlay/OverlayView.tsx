"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { money } from "@/dash/streamCalc";
import {
  overlayKeyOk,
  watchLiveOverlay,
  type LiveOverlay,
} from "@/dash/streams";
import { isFirebaseConfigured } from "@/turbo-inventory/firebase";

export default function OverlayView() {
  const search = useSearchParams();
  const key = search.get("key");
  const [overlay, setOverlay] = useState<LiveOverlay | null>(null);
  const allowed = overlayKeyOk(key);

  useEffect(() => {
    if (!allowed || !isFirebaseConfigured()) return;
    return watchLiveOverlay(setOverlay);
  }, [allowed]);

  if (!allowed || !overlay?.live) {
    return (
      <main
        className="min-h-dvh bg-transparent"
        style={{ background: "transparent" }}
      />
    );
  }

  return (
    <main
      className="min-h-dvh bg-transparent p-4"
      style={{ background: "transparent" }}
    >
      <div className="inline-flex gap-5 rounded-2xl bg-black/65 px-5 py-4 text-white shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-sm">
        <div>
          <p className="text-xs font-semibold tracking-[0.18em] text-white/70 uppercase">
            Net profit
          </p>
          <p
            className={`mt-1 text-4xl font-extrabold tabular-nums tracking-tight ${
              overlay.net >= 0 ? "text-emerald-400" : "text-red-400"
            }`}
            style={{ textShadow: "0 2px 10px rgba(0,0,0,0.55)" }}
          >
            {money(overlay.net)}
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold tracking-[0.18em] text-white/70 uppercase">
            {overlay.roundName} net profit
          </p>
          <p
            className={`mt-1 text-4xl font-extrabold tabular-nums tracking-tight ${
              overlay.roundNet >= 0 ? "text-emerald-400" : "text-red-400"
            }`}
            style={{ textShadow: "0 2px 10px rgba(0,0,0,0.55)" }}
          >
            {money(overlay.roundNet)}
          </p>
        </div>
      </div>
    </main>
  );
}
