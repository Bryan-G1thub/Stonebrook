import { TurboThemeProvider } from "@/dash/theme";

export default function AuctionStreamerLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <TurboThemeProvider>{children}</TurboThemeProvider>;
}
