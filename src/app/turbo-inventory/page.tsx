import type { Metadata, Viewport } from "next";
import SourcingApp from "./SourcingApp";

export const metadata: Metadata = {
  title: "Inventory",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function TurboInventoryPage() {
  return <SourcingApp />;
}
