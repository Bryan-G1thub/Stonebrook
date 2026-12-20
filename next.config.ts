import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    domains: ["images.unsplash.com"],
  },
  // firebase-admin must stay external or API routes crash at import time (raw 500).
  serverExternalPackages: ["firebase-admin"],
};

export default nextConfig;
