import type { Metadata } from "next";
import { Suspense } from "react";
import OverlayView from "./OverlayView";

export const metadata: Metadata = {
  title: "Overlay",
  robots: { index: false, follow: false },
};

export default function OverlayPage() {
  return (
    <Suspense fallback={<main className="min-h-dvh bg-transparent" />}>
      <OverlayView />
    </Suspense>
  );
}
