import type { Metadata, Viewport } from "next";
import { DashAuthProvider } from "@/dash/auth";

export const metadata: Metadata = {
  title: "Dash",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function DashLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <DashAuthProvider>{children}</DashAuthProvider>;
}
