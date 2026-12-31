import type { Metadata } from "next";
import SourcingApp from "../SourcingApp";

export const metadata: Metadata = {
  title: "Main inventory",
  robots: { index: false, follow: false },
};

export default function MainInventoryPage() {
  return <SourcingApp view="main" />;
}
