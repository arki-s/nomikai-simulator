import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { isAuthError, isAuthSessionMissingError, type SupabaseClient } from "@supabase/supabase-js";

type Config = { url: string; publishableKey: string };

export function readAuthConfig(env: {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
}): Config | null {
  const rawUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  // 通常利用者用の公開キーだけを受け付ける。特権キーや旧JWTキーへのフォールバックはしない。
  if (!rawUrl || !publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) return null;
  try {
    const url = new URL(rawUrl);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    return { url: url.origin, publishableKey };
  } catch {
    return null;
  }
}

export function createRequestClient(config: Config, cookies: CookieMethodsServer): SupabaseClient {
  // リクエストごとにクライアントを新規作成。後続DB操作も本人のセッションを持つこのclientを使う。
  return createServerClient(config.url, config.publishableKey, {
    cookies,
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: config.url.startsWith("https:") },
  });
}

type AuthClient = { auth: Pick<SupabaseClient["auth"], "getUser"> };

export type AuthContext<T = SupabaseClient> =
  | { status: "authenticated"; userId: string; client: T }
  | { status: "unauthenticated" | "unavailable" | "unconfigured" };

export async function verifyAuth<T extends AuthClient>(client: T): Promise<AuthContext<T>> {
  try {
    // Cookieのuser情報やリクエストの本人IDではなく、Authサーバーが確認した本人を採用する。
    // SDKは必要に応じてセッションを更新する。更新不能な期限切れは本人として扱わない。
    const { data, error } = await client.auth.getUser();
    if (error) {
      if (isAuthSessionMissingError(error) ||
          (isAuthError(error) && (error.status === 400 || error.status === 401 || error.status === 403))) {
        return { status: "unauthenticated" };
      }
      return { status: "unavailable" };
    }
    const user = data.user;
    if (!user?.id || !user.email_confirmed_at || user.is_anonymous) {
      return { status: "unauthenticated" };
    }
    // 本人識別のみ。プロフィールの有効性や所属などは各DB操作で別途判定する。
    return { status: "authenticated", userId: user.id, client };
  } catch {
    return { status: "unavailable" };
  }
}

export function currentUserResponse(context: AuthContext<unknown>): Response {
  const headers = { "Cache-Control": "private, no-store, max-age=0" };
  if (context.status === "authenticated") {
    // クライアント・セッション・メールなどをレスポンスに含めない。
    return Response.json({ userId: context.userId }, { headers });
  }
  const unauthorized = context.status === "unauthenticated";
  return Response.json(
    { error: unauthorized ? "認証が必要です" : "認証サービスを利用できません" },
    { status: unauthorized ? 401 : 503, headers },
  );
}
