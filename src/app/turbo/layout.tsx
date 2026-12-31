import type { Metadata, Viewport } from "next";
import { DashAuthProvider } from "@/dash/auth";
import { TurboThemeProvider } from "@/dash/theme";

export const metadata: Metadata = {
  title: "Turbo TCG",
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
  return (
    <TurboThemeProvider>
      <DashAuthProvider>{children}</DashAuthProvider>
    </TurboThemeProvider>
  );
}
