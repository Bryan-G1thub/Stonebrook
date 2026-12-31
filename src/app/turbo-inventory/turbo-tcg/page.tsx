import type { Metadata } from "next";
import SourcingApp from "../SourcingApp";

export const metadata: Metadata = {
  title: "Turbo TCG inventory",
  robots: { index: false, follow: false },
};

export default function TurboTcgInventoryPage() {
  return <SourcingApp view="turbo-tcg" />;
}
