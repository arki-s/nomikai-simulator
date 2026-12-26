import assert from "node:assert/strict";
import test from "node:test";
import { AuthApiError, AuthSessionMissingError, type User } from "@supabase/supabase-js";
import { createRequestClient, currentUserResponse, readAuthConfig, verifyAuth } from "./session";

const env = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
};
const user: User = {
  id: "10000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
  app_metadata: {},
  user_metadata: {},
};

test("ローカルAPIと公開キーのみで設定できる", () => {
  assert.deepEqual(readAuthConfig(env), {
    url: env.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  assert.equal(readAuthConfig({ ...env, NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid" })?.url, "https://example.invalid");
});

test("未設定・特権キー・不正なURLでは認証クライアントを作らない", () => {
  assert.equal(readAuthConfig({}), null);
  for (const key of ["", "sb_secret_fixture", "replace-with-local-publishable-key", "legacy-key"]) {
    assert.equal(readAuthConfig({ ...env, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key }), null);
  }
  for (const url of ["invalid", "http://example.invalid", "https://example.invalid/path", "https://example.invalid/?key=fixture"]) {
    assert.equal(readAuthConfig({ ...env, NEXT_PUBLIC_SUPABASE_URL: url }), null);
  }
});

test("サーバーが確認した本人IDと同じリクエストのDBクライアントを返す", async () => {
  let calls = 0;
  const client = {
    auth: { getUser: async () => { calls++; return { data: { user }, error: null }; } },
  };
  const result = await verifyAuth(client);
  assert.equal(calls, 1);
  assert.equal(result.status, "authenticated");
  if (result.status !== "authenticated") assert.fail();
  assert.equal(result.userId, user.id);
  assert.equal(result.client, client);
  const resp = currentUserResponse(result);
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), { userId: user.id });
  assert.match(resp.headers.get("Cache-Control") ?? "", /private, no-store/);
});

test("セッションなし・更新不能な期限切れは本人を返さない", async () => {
  for (const error of [
    new AuthSessionMissingError(),
    new AuthApiError("expired", 401, "session_expired"),
    new AuthApiError("refresh expired", 400, "refresh_token_not_found"),
  ]) {
    const result = await verifyAuth({ auth: { getUser: async () => ({ data: { user: null }, error }) } });
    assert.deepEqual(result, { status: "unauthenticated" });
    const resp = currentUserResponse(result);
    assert.equal(resp.status, 401);
    assert.deepEqual(await resp.json(), { error: "認証が必要です" });
  }
});

test("未確認メール・匿名セッションは本人操作に使えない", async () => {
  for (const account of [{ ...user, email_confirmed_at: undefined }, { ...user, is_anonymous: true }]) {
    assert.deepEqual(await verifyAuth({ auth: { getUser: async () => ({ data: { user: account }, error: null }) } }),
      { status: "unauthenticated" });
  }
});

test("Auth障害は未検証の本人を返さず、再試行可能な503にする", async () => {
  for (const client of [
    { auth: { getUser: async () => ({ data: { user: null }, error: new AuthApiError("internal", 500, "unexpected_failure") }) } },
    { auth: { getUser: async () => { throw new Error("unavailable"); } } },
  ]) {
    const result = await verifyAuth(client);
    assert.deepEqual(result, { status: "unavailable" });
    const resp = currentUserResponse(result);
    assert.equal(resp.status, 503);
    assert.deepEqual(await resp.json(), { error: "認証サービスを利用できません" });
  }
  assert.equal(currentUserResponse({ status: "unconfigured" }).status, 503);
});

test("実SSR SDKはリクエストごとに別のクライアントで、Cookieなしなら認証しない", async () => {
  const config = readAuthConfig(env);
  assert.ok(config);
  const cookies = { getAll: () => [], setAll: () => {} };
  const a = createRequestClient(config, cookies);
  const b = createRequestClient(config, cookies);
  assert.notEqual(a, b);
  assert.deepEqual(await verifyAuth(a), { status: "unauthenticated" });
  assert.deepEqual(await verifyAuth(b), { status: "unauthenticated" });
});

test("SSR SDKで通常ログイン相当のCookieを読み、Auth確認後も本人のDBセッションを引き継ぐ", async (t) => {
  const config = readAuthConfig(env);
  assert.ok(config);
  const jar = new Map<string, string>();
  const cookies = {
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    setAll: (updates: { name: string; value: string }[]) => {
      for (const { name, value } of updates) jar.set(name, value);
    },
  };
  const calls: string[] = [];
  // 外部通信なし。架空のAuth/Data APIが通常のログイン・本人照会・DB取得に応答する。
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(init?.headers);
    assert.equal(url.origin, config.url);
    assert.equal(headers.get("apikey"), config.publishableKey);
    assert.equal(init?.cache, "no-store");
    calls.push(url.pathname);
    if (url.pathname === "/auth/v1/token") {
      assert.equal(url.searchParams.get("grant_type"), "password");
      return Response.json({ access_token: "fixture-access", refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, user });
    }
    assert.equal(headers.get("authorization"), "Bearer fixture-access");
    if (url.pathname === "/auth/v1/user") return Response.json(user);
    if (url.pathname === "/rest/v1/profiles") return Response.json([{ id: user.id }]);
    assert.fail("unexpected fixture request");
  });
  const login = createRequestClient(config, cookies);
  assert.equal((await login.auth.signInWithPassword({ email: "fixture@example.invalid", password: "fixture-password" })).error, null);
  assert.ok(jar.size > 0);
  const context = await verifyAuth(createRequestClient(config, cookies));
  assert.equal(context.status, "authenticated");
  if (context.status !== "authenticated") assert.fail();
  assert.equal(context.userId, user.id);
  const result = await context.client.from("profiles").select("id").eq("id", context.userId);
  assert.equal(result.error, null);
  assert.deepEqual(result.data, [{ id: user.id }]);
  assert.deepEqual(calls, ["/auth/v1/token", "/auth/v1/user", "/rest/v1/profiles"]);
});

test("SSR SDKで期限切れのセッション更新が拒否された場合は本人を返さない", async (t) => {
  const config = readAuthConfig(env);
  assert.ok(config);
  const jar = new Map<string, string>();
  const cookies = {
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    setAll: (updates: { name: string; value: string }[]) => {
      for (const { name, value } of updates) jar.set(name, value);
    },
  };
  let refreshes = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    assert.equal(url.origin, config.url);
    assert.equal(url.pathname, "/auth/v1/token");
    if (url.searchParams.get("grant_type") === "password") {
      return Response.json({
        access_token: "fixture-expired-access", refresh_token: "fixture-expired-refresh",
        token_type: "bearer", expires_in: 1, expires_at: Math.floor(Date.now() / 1000) - 60, user,
      });
    }
    assert.equal(url.searchParams.get("grant_type"), "refresh_token");
    refreshes++;
    return Response.json({ code: "refresh_token_not_found", msg: "fixture expired" }, { status: 400 });
  });
  const login = createRequestClient(config, cookies);
  assert.equal((await login.auth.signInWithPassword({ email: "fixture@example.invalid", password: "fixture-password" })).error, null);
  const context = await verifyAuth(createRequestClient(config, cookies));
  assert.deepEqual(context, { status: "unauthenticated" });
  assert.ok(refreshes > 0);
});
