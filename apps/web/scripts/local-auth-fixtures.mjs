import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

const LOCAL_URL = "http://127.0.0.1:54321";
const MARKER = "nomikai-local-auth-fixture-v1";
class FixtureError extends Error {}
// 公開してよい架空アカウントのローカル専用パスワード。実サービスでは絶対に使わない。
export const FIXTURE_PASSWORD = "Nomikai-local-fixture-only-2026!";
export const FIXTURES = Object.freeze([
  { key: "dual-owner-member", id: "ad000000-0000-4000-8000-000000000001", email: "dual-owner-member@nomikai.example.invalid" },
  { key: "a-admin", id: "ad000000-0000-4000-8000-000000000002", email: "a-admin@nomikai.example.invalid" },
  { key: "a-member", id: "ad000000-0000-4000-8000-000000000003", email: "a-member@nomikai.example.invalid" },
  { key: "b-owner", id: "ad000000-0000-4000-8000-000000000004", email: "b-owner@nomikai.example.invalid" },
  { key: "unaffiliated", id: "ad000000-0000-4000-8000-000000000005", email: "unaffiliated@nomikai.example.invalid" },
].map(Object.freeze));

// CLI statusの情報以外は使わない。HTTPS/他ホスト/別ポートや旧キーへのフォールバックは禁止。
export function readLocalConfig(status) {
  if (status?.API_URL !== LOCAL_URL ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(status?.PUBLISHABLE_KEY ?? "") ||
      !/^sb_secret_[A-Za-z0-9_-]+$/.test(status?.SECRET_KEY ?? "")) {
    throw new FixtureError("Expected the local Supabase API and local publishable/secret keys.");
  }
  return { url: LOCAL_URL, publishableKey: status.PUBLISHABLE_KEY, secretKey: status.SECRET_KEY };
}

function loadLocalConfig() {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: "1" };
  delete env.SUPABASE_STACK;
  delete env.SUPABASE_EXPERIMENTAL_STACK_ENABLED;
  const result = spawnSync(resolve(root, "tools/supabase-cli/node_modules/.bin/supabase"),
    ["--workdir", root, "status", "-o", "json", "--network-id", "nomikai-simulator-local"],
    { cwd: root, env, encoding: "utf8", timeout: 30_000 });
  if (result.status !== 0) throw new FixtureError("Local Supabase is unavailable. Run make supabase-up first.");
  // stdoutにはローカル鍵が含まれるので、例外も含めそのまま表示しない。
  let status;
  try { status = JSON.parse(result.stdout); } catch {
    throw new FixtureError("Could not parse local Supabase status.");
  }
  return readLocalConfig(status);
}

function client(url, key) {
  if (url !== LOCAL_URL) throw new FixtureError("Only the local fixture API is allowed.");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      if (target.origin !== LOCAL_URL) throw new FixtureError("Non-local fixture request refused.");
      return fetch(input, { ...init, redirect: "error" });
    } },
  });
}

// 通常権限のクライアントは毎回新規。admin用キーはここに渡さない。
export function createFixtureClient(config) {
  if (config.url !== LOCAL_URL || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey)) {
    throw new FixtureError("Expected a local publishable key.");
  }
  return client(config.url, config.publishableKey);
}

export function createFixtureAdmin(config) {
  if (config.url !== LOCAL_URL || !/^sb_secret_[A-Za-z0-9_-]+$/.test(config.secretKey)) {
    throw new FixtureError("Expected a local secret key.");
  }
  return client(config.url, config.secretKey).auth.admin;
}

function matchesFixture(user, fixture) {
  return user?.id === fixture.id && user.email === fixture.email &&
    user.role === "authenticated" && !!user.email_confirmed_at &&
    user.app_metadata?.nomikai_fixture === MARKER;
}

// Admin APIはこの明示的なローカル準備だけ。既存ユーザーは一切更新・削除しない。
export async function ensureFixtures(admin) {
  let created = 0;
  for (const fixture of FIXTURES) {
    let { data, error } = await admin.getUserById(fixture.id);
    if (error && error.status !== 404) throw new FixtureError(`Fixture lookup failed: ${fixture.key}`);
    if (error?.status === 404) {
      ({ data, error } = await admin.createUser({
        id: fixture.id, email: fixture.email, password: FIXTURE_PASSWORD,
        email_confirm: true, app_metadata: { nomikai_fixture: MARKER },
      }));
      if (error) throw new FixtureError(`Fixture creation failed: ${fixture.key}`);
      created++;
    }
    if (!matchesFixture(data?.user, fixture)) {
      throw new FixtureError(`Fixture identity conflict: ${fixture.key}; no existing user was changed.`);
    }
  }
  return created;
}

export async function verifyFixtures(newClient) {
  const anon = newClient();
  const { data: anonymous, error: anonymousError } = await anon.auth.getSession();
  if (anonymousError || anonymous?.session !== null) throw new FixtureError("Anonymous client is not session-free.");
  for (const fixture of FIXTURES) {
    // 全員が通常のauthenticated。キーの名称は後続の所属検証用ラベルであって認可情報ではない。
    const signedIn = newClient();
    const { data, error } = await signedIn.auth.signInWithPassword({ email: fixture.email, password: FIXTURE_PASSWORD });
    if (error || !data?.session || !matchesFixture(data.user, fixture)) {
      throw new FixtureError(`Fixture login failed: ${fixture.key}`);
    }
    const verified = await signedIn.auth.getUser();
    if (verified.error || !matchesFixture(verified.data?.user, fixture)) {
      throw new FixtureError(`Fixture verification failed: ${fixture.key}`);
    }
    const out = await signedIn.auth.signOut({ scope: "local" });
    if (out.error) throw new FixtureError(`Fixture sign-out failed: ${fixture.key}`);
    const after = await signedIn.auth.getSession();
    if (after.error || after.data?.session !== null) throw new FixtureError(`Fixture session was not cleared: ${fixture.key}`);
  }
  const unchanged = await anon.auth.getSession();
  if (unchanged.error || unchanged.data?.session !== null) throw new FixtureError("Anonymous client session changed.");
}

async function main() {
  const config = loadLocalConfig();
  const admin = createFixtureAdmin(config);
  const created = await ensureFixtures(admin);
  // 秘密鍵は通常クライアントと分け、セッションは保存しない。実メール送信は行わない。
  await verifyFixtures(() => createFixtureClient({ url: config.url, publishableKey: config.publishableKey }));
  console.log(`Local fixtures: ${created} created, ${FIXTURES.length - created} reused; five confirmed user sessions and anonymous client verified.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    // SDKやCLIの生レスポンスをログに出さない。既知のエラーも秘密情報を含まない。
    console.error(error instanceof FixtureError
      ? error.message : "Local fixture verification failed.");
    process.exitCode = 1;
  });
}
