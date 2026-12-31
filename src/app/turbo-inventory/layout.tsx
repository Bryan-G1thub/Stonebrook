import { TurboThemeProvider } from "@/dash/theme";

export default function InventoryLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <TurboThemeProvider>{children}</TurboThemeProvider>;
}
