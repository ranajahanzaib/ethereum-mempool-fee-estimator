import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@blocksignal/ui", "@blocksignal/api-client", "@blocksignal/visualization",
    "@blocksignal/contracts", "@blocksignal/config",
  ],
};

export default config;
