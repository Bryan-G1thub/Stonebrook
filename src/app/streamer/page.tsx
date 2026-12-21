import type { Metadata } from "next";
import { Suspense } from "react";
import StreamerHome from "./StreamerHome";

export const metadata: Metadata = {
  title: "Streamer hub",
  robots: { index: false, follow: false },
};

export default function StreamerPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh items-center justify-center bg-zinc-950 text-sm text-zinc-500">
          Loading…
        </main>
      }
    >
      <StreamerHome />
    </Suspense>
  );
}
