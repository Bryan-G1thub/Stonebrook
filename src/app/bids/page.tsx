import type { Metadata } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import BidsTool from "./BidsTool";

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["300", "500"],
  variable: "--font-bids-body",
});

export const metadata: Metadata = {
  title: "Bids",
  description: "Internal surprise set auction tool.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function BidsPage() {
  return (
    <div className={ibmPlexSans.variable}>
      <BidsTool />
    </div>
  );
}
