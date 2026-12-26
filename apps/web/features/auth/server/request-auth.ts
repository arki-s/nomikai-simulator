import "server-only";
import { cookies } from "next/headers";
import { createRequestClient, readAuthConfig, verifyAuth, type AuthContext } from "./session";

// Cookieを書き戻せるRoute Handler / Server Actionから、レスポンス生成前に呼ぶ。
// Server Componentでの更新・Proxy連携は保護画面を導入するときに実装する。
export async function getRequestAuth(): Promise<AuthContext> {
  const config = readAuthConfig({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  if (!config) return { status: "unconfigured" };
  try {
    const store = await cookies();
    const client = createRequestClient(config, {
      getAll: () => store.getAll(),
      setAll: (updates) => {
        for (const { name, value, options } of updates) {
          store.set(name, value, options);
        }
      },
    });
    return await verifyAuth(client);
  } catch {
    // Cookie更新やAuth通信が失敗しても、未検証の本人として処理しない。
    return { status: "unavailable" };
  }
}
