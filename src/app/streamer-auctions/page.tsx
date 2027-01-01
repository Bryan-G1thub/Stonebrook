import type { Metadata } from "next";
import { Suspense } from "react";
import AuctionStreamerHome from "./AuctionStreamerHome";

export const metadata: Metadata = {
  title: "Streamer hub second channel",
  robots: { index: false, follow: false },
};

export default function AuctionStreamerPage() {
  return (
    <Suspense
      fallback={
        <main className="hub-page flex min-h-dvh items-center justify-center text-sm text-zinc-500">
          Loading…
        </main>
      }
    >
      <AuctionStreamerHome />
    </Suspense>
  );
}
