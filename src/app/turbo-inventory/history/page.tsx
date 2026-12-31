import type { Metadata } from "next";
import SourcingApp from "../SourcingApp";

export const metadata: Metadata = {
  title: "Inventory history",
  robots: { index: false, follow: false },
};

export default function InventoryHistoryPage() {
  return <SourcingApp view="history" />;
}
