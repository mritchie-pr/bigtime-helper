import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the Turbopack root to this project (a stray lockfile exists higher up).
  // Native modules (Keychain access) must not be bundled.
  serverExternalPackages: ["@azure/msal-node", "@azure/msal-node-extensions", "@azure/msal-node-runtime"],
  turbopack: { root: __dirname },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
