import type { Metadata } from "next";
import { DashAuthGate } from "@/dash/auth";
import AuctionBoard from "../AuctionBoard";

export const metadata: Metadata = {
  title: "Auctions stream",
  robots: { index: false, follow: false },
};

export default async function AuctionStreamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <DashAuthGate>
      <AuctionBoard streamId={id} />
    </DashAuthGate>
  );
}
