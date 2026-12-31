import type { Metadata } from "next";
import SourcingApp from "../SourcingApp";

export const metadata: Metadata = {
  title: "Sold",
  robots: { index: false, follow: false },
};

export default function SoldPage() {
  return <SourcingApp view="sold" />;
}
