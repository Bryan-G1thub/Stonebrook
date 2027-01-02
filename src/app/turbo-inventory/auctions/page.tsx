import type { Metadata } from "next";
import SourcingApp from "../SourcingApp";

export const metadata: Metadata = {
  title: "Auctions inventory",
  robots: { index: false, follow: false },
};

export default function AuctionsInventoryPage() {
  return <SourcingApp view="auctions" />;
}
