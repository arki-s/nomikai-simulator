import assert from "node:assert/strict";
import test from "node:test";
import { AuthApiError, type SupabaseClient, type User } from "@supabase/supabase-js";
import { confirm, displayName, getProfile, localRegistrationConfig, register, retryProfile } from "./registration";
import { createRequestClient, readAuthConfig, verifyAuth } from "./session";

const url = "http://127.0.0.1:54321";
const key = "sb_publishable_fixture";
const config = readAuthConfig({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key })!;
const email = "registration@nomikai.example.invalid";
const user: User = {
  id: "20000000-0000-4000-8000-000000000001", email, aud: "authenticated",
  email_confirmed_at: "2026-12-30T00:00:00Z", created_at: "2026-12-30T00:00:00Z",
  app_metadata: {}, user_metadata: {},
};
const registered = { user, session: null };
const password = "local-fixture-password";
const token = "12345678"; // SDKのモック専用。実際の確認コードは使用しない。
const req = (body: unknown, extra: Record<string, string> = {}) => new Request("http://localhost:3000/api/auth", {
  method: "POST", headers: { "Content-Type": "application/json", ...extra }, body: JSON.stringify(body),
});
test("登録はローカルAuthだけ、入力は架空メールと長さを制限", async () => {
  assert.equal(localRegistrationConfig(config), true);
  assert.equal(localRegistrationConfig(null), false);
  assert.equal(localRegistrationConfig({ url: "https://example.invalid", publishableKey: key }), false);
  let calls = 0;
  const client = { auth: { signUp: async () => { calls++; return { data: registered, error: null }; } } };
  for (const body of [{ email: "user@example.com", password }, { email, password: "short" },
    { email, password: "あ".repeat(25) }, { password }, null]) {
    assert.equal((await register(req(body), client)).status, 400);
  }
  assert.equal((await register(req({ email, password }, { Origin: "https://other.example.invalid" }), client)).status, 400);
  assert.equal((await register(req({ email, password }, { "Content-Type": "text/plain" }), client)).status, 400);
  assert.equal(calls, 0);
});
test("登録は確認待ちだけを返し、既存メールの有無を返さない", async () => {
  for (const error of [null, new AuthApiError("fixture", 422, "user_already_exists")]) {
    const client = { auth: { signUp: async () => ({ data: registered, error }) } } as unknown as {auth: Pick<SupabaseClient["auth"],"signUp">};
    const response = await register(req({ email, password }), client);
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { status: "confirmation_required" });
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  }
});
test("名称の長さ・空白・不可視文字だけを拒否", () => {
  assert.equal(displayName("　本人　"), "本人");
  assert.equal(displayName("😀".repeat(40)), "😀".repeat(40));
  for (const name of ["", "　", "\u200b", "😀".repeat(41), null]) assert.equal(displayName(name), null);
});
test("未確認はプロフィール作成・取得不可。確認後に本人セッションで作り、再試行と取得で既存値を保持", async (t) => {
  const jar = new Map<string, string>();
  const cookies = { getAll: () => Array.from(jar, ([name,value]) => ({name,value})), setAll: (updates: { name: string; value: string }[]) => { for (const {name,value} of updates) jar.set(name,value); } };
  let profile: { id: string; display_name: string; status: string } | null = null;
  let rpcCalls = 0;
  let failureOnce = true;
  const client = () => createRequestClient(config, cookies);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(init?.headers);
    assert.equal(path.origin, url);
    assert.equal(headers.get("apikey"), key);
    if (path.pathname === "/auth/v1/verify") {
      assert.deepEqual(JSON.parse(String(init?.body)), { email, token, type: "email", gotrue_meta_security: {} });
      return Response.json({ access_token: "fixture-access", refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, user });
    }
    assert.equal(headers.get("authorization"), "Bearer fixture-access");
    if (path.pathname === "/auth/v1/user") return Response.json(user);
    if (path.pathname === "/rest/v1/rpc/initialize_own_profile") {
      rpcCalls++;
      if (failureOnce) {
        failureOnce = false;
        return Response.json({ code: "XX000", message: "fixture transient error" }, { status: 500 });
      }
      const {p_display_name} = JSON.parse(String(init?.body));
      assert.deepEqual(Object.keys(JSON.parse(String(init?.body))), ["p_display_name"]);
      profile ??= { id: user.id, display_name: p_display_name, status: "active" };
      return Response.json(profile);
    }
    if (path.pathname === "/rest/v1/profiles") {
      assert.equal(path.searchParams.get("id"), "eq." + user.id);
      return Response.json([profile]);
    }
    assert.fail("unexpected fixture request");
  });
  const auth = () => verifyAuth(client());
  assert.equal((await retryProfile(req({ displayName: "本人" }), auth)).status, 401);
  assert.equal((await getProfile(await auth())).status, 401);
  assert.equal(rpcCalls, 0);
  const confirmed = await confirm(req({email, token, displayName: "本人", userId: "other", status: "active"}), client());
  assert.equal(confirmed.status, 503);
  assert.equal(rpcCalls, 1);
  assert.ok(jar.size);
  const retry = await retryProfile(req({ displayName: "本人", userId: "other" }), auth);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { profile: { id: user.id, displayName: "本人", status: "active" } });
  const repeat = await retryProfile(req({ displayName: "別名" }), auth);
  assert.equal(repeat.status, 200);
  assert.equal((await repeat.json()).profile.displayName, "本人");
  const own = await getProfile(await auth());
  assert.equal(own.status, 200);
  assert.deepEqual(await own.json(), { profile: { id: user.id, displayName: "本人", status: "active" } });
});
