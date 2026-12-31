import PageFade from "../PageFade";

export default function InventoryTemplate({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PageFade>{children}</PageFade>;
}
