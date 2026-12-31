import PageFade from "../PageFade";

export default function StreamerTemplate({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PageFade>{children}</PageFade>;
}
