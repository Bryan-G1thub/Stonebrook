import type { Metadata } from "next";
import { DashAuthGate } from "@/dash/auth";
import StreamBoard from "../StreamBoard";

export const metadata: Metadata = {
  title: "Stream",
  robots: { index: false, follow: false },
};

export default async function StreamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <DashAuthGate>
      <StreamBoard streamId={id} />
    </DashAuthGate>
  );
}
