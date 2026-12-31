"use client";

import { useState } from "react";

export default function PageFade({
  children,
}: {
  children: React.ReactNode;
}) {
  const [fading, setFading] = useState(true);

  return (
    <div
      className={fading ? "page-fade" : undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setFading(false);
      }}
    >
      {children}
    </div>
  );
}
