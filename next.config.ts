import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    domains: ["images.unsplash.com"],
  },
  // Keep Admin SDK + its JWT deps external so Vercel doesn't smash ESM/CJS.
  serverExternalPackages: ["firebase-admin", "jose", "@google-cloud/firestore"],
};

export default nextConfig;
