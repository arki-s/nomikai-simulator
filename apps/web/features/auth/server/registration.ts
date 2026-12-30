import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readAuthConfig, verifyAuth, type AuthContext } from "./session";

type Config = NonNullable<ReturnType<typeof readAuthConfig>>;
type Profile = { id: string; display_name: string; status: "active" | "suspended" | "withdrawn" };
type ProfileClient = Pick<SupabaseClient, "rpc" | "from">;
type RegisterClient = { auth: Pick<SupabaseClient["auth"], "signUp"> };
type ConfirmClient = ProfileClient & { auth: Pick<SupabaseClient["auth"], "verifyOtp" | "getUser"> };

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const respond = (status: number, body: object) => Response.json(body, { status, headers });
export const unavailable = () => respond(503, { error: "認証・登録サービスを利用できません。再試行してください" });
const unauthorized = () => respond(401, { error: "確認済みの認証が必要です" });
const invalid = () => respond(400, { error: "入力内容を確認してください" });

// 外部メール配信は対象外。登録・確認はループバックの開発用Authに限定する。
export function localRegistrationConfig(config: Config | null): config is Config {
  return !!config && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(config.url).hostname);
}

export function createRegistrationClient(config: Config): RegisterClient {
  // 未確認の登録要求から、ブラウザに認証Cookieを発行しない。
  return createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", redirect: "error" }) },
  });
}

function emailForLocal(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  // 開発中は架空のアドレスだけ。実メールを受け付けるのは設定・運用が決まってから。
  return email.length <= 254 && /^[^\s@]+@(?:[a-z0-9-]+\.)+invalid$/.test(email) ? email : null;
}

export function displayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return Array.from(name).length <= 40 && /[^\s\p{Cf}]/u.test(name) ? name : null;
}

async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  // Cookieを変更する操作は同一オリジンのJSON POSTのみ。ヘッダーなしのCLIも許可。
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return null;
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch { return null; }
}

export async function register(request: Request, client: RegisterClient): Promise<Response> {
  const body = await jsonBody(request);
  const email = emailForLocal(body?.email);
  const password = body?.password;
  if (!email || typeof password !== "string" || password.length < 8 || new TextEncoder().encode(password).length > 72) return invalid();
  try {
    const { data, error } = await client.auth.signUp({ email, password });
    if (error) {
      // 登録済みメールアドレスの有無を応答で明かさない。制限・障害は再試行できる形で扱う。
      if (error.code === "user_already_exists" || error.code === "email_exists") {
        return respond(202, { status: "confirmation_required" });
      }
      if (error.status === 429) return respond(429, { error: "時間をおいて再試行してください" });
      return (error.status ?? 500) < 500 ? invalid() : unavailable();
    }
    if (data.session) return unavailable(); // 確認不要の設定を正常登録として扱わない
    return respond(202, { status: "confirmation_required" });
  } catch { return unavailable(); }
}

function profileResponse(data: Profile | null, userId: string): Response {
  if (!data || data.id !== userId) return unavailable();
  return respond(200, { profile: { id: data.id, displayName: data.display_name, status: data.status } });
}

async function initializeProfile(context: AuthContext<ProfileClient>, name: string): Promise<Response> {
  if (context.status !== "authenticated") return context.status === "unauthenticated" ? unauthorized() : unavailable();
  try {
    // 本人セッションで専用RPCを呼ぶ。クライアントから渡されたID・状態は使わない。
    const { data, error } = await context.client.rpc("initialize_own_profile", { p_display_name: name }).single<Profile>();
    if (error) return error.code === "42501" ? unauthorized() : error.code === "22023" || error.code === "23514" ? invalid() : unavailable();
    return profileResponse(data, context.userId);
  } catch { return unavailable(); }
}

export async function confirm(request: Request, client: ConfirmClient): Promise<Response> {
  const body = await jsonBody(request);
  const email = emailForLocal(body?.email);
  const token = body?.token;
  const name = displayName(body?.displayName);
  if (!email || typeof token !== "string" || !/^\d{8}$/.test(token) || !name) return invalid();
  try {
    // メールの確認後、Authサーバーで本人を再確認してからDB操作する。
    const { error } = await client.auth.verifyOtp({ email, token, type: "email" });
    if (error) return error.status === 429 ? respond(429, { error: "時間をおいて再試行してください" }) :
      (error.status ?? 500) < 500 ? invalid() : unavailable();
    return await initializeProfile(await verifyAuth(client), name);
  } catch { return unavailable(); }
}

export async function retryProfile(request: Request, getAuth: () => Promise<AuthContext<ProfileClient>>): Promise<Response> {
  const body = await jsonBody(request);
  const name = displayName(body?.displayName);
  if (!name) return invalid();
  try { return await initializeProfile(await getAuth(), name); }
  catch { return unavailable(); }
}

export async function getProfile(context: AuthContext<ProfileClient>): Promise<Response> {
  if (context.status !== "authenticated") return context.status === "unauthenticated" ? unauthorized() : unavailable();
  try {
    const { data, error } = await context.client.from("profiles").select("id,display_name,status").eq("id", context.userId).maybeSingle<Profile>();
    if (error) return unavailable();
    if (!data) return respond(404, { error: "プロフィールが未登録です" });
    return profileResponse(data, context.userId);
  } catch { return unavailable(); }
}
