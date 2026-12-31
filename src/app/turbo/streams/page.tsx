import type { Metadata } from "next";
import StreamsHome from "./StreamsHome";

export const metadata: Metadata = {
  title: "Streams",
  robots: { index: false, follow: false },
};

export default function StreamsPage() {
  return <StreamsHome />;
}
