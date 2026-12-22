import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function nextConfig(phase: string): NextConfig {
  return {
    // 開発プレビューは本番ビルドのルートに含めない。
    ...(phase === PHASE_DEVELOPMENT_SERVER
      ? { pageExtensions: ["dev.tsx", "tsx", "ts", "jsx", "js"] }
      : {}),
    // Track dependency upgrades in package.json rather than startup-generated upgrade instructions.
    experimental: { agentUpgrade: false },
  };
}
