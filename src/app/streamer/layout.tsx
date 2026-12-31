import { TurboThemeProvider } from "@/dash/theme";

export default function StreamerLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <TurboThemeProvider>{children}</TurboThemeProvider>;
}
