import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Track dependency upgrades in package.json rather than startup-generated upgrade instructions.
  experimental: { agentUpgrade: false },
};

export default nextConfig;
