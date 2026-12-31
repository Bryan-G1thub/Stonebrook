import PageFade from "../PageFade";

export default function TurboTemplate({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PageFade>{children}</PageFade>;
}
