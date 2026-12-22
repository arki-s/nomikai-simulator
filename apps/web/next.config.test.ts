import assert from "node:assert/strict";
import test from "node:test";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import nextConfig from "./next.config";

test("開発専用ページの拡張子を開発時だけ認識する", () => {
  assert.deepEqual(nextConfig(PHASE_DEVELOPMENT_SERVER).pageExtensions, ["dev.tsx", "tsx", "ts", "jsx", "js"]);
  // 本番のビルド・起動はNext.jsの既定拡張子を使い、開発用のページを公開しない。
  assert.equal(nextConfig(PHASE_PRODUCTION_BUILD).pageExtensions, undefined);
  assert.equal(nextConfig(PHASE_PRODUCTION_SERVER).pageExtensions, undefined);
});
