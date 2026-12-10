import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the Turbopack root to this project (a stray lockfile exists higher up).
  turbopack: { root: __dirname },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
