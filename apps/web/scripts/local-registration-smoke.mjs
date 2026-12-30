import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = resolve(root, "apps/web");
const app = "http://127.0.0.1:3100";
const mailpit = "http://127.0.0.1:54324";
const localApi = "http://127.0.0.1:54321";
let phase = "local status";
function check(condition) { if (!condition) throw new Error("Smoke check failed"); }

function publicConfig() {
  const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: "1" };
  delete env.SUPABASE_STACK;
  delete env.SUPABASE_EXPERIMENTAL_STACK_ENABLED;
  const result = spawnSync(resolve(root, "tools/supabase-cli/node_modules/.bin/supabase"),
    ["--workdir", root, "status", "-o", "json", "--network-id", "nomikai-simulator-local"],
    { cwd: root, env, encoding: "utf8", timeout: 30_000 });
  check(result.status === 0);
  const status = JSON.parse(result.stdout);
  check(status.API_URL === localApi && /^sb_publishable_[A-Za-z0-9_-]+$/.test(status.PUBLISHABLE_KEY));
  return { NEXT_PUBLIC_SUPABASE_URL: localApi, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY };
}

const jar = new Map();
async function call(path, body, session = true) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (session && jar.size) headers.cookie = [...jar].map(([k,v]) => k + "=" + v).join("; ");
  const response = await fetch(app + path, { method: body === undefined ? "GET" : "POST", headers,
    body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (session) for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0,eq), pair.slice(eq+1));
  }
  return response;
}

async function otpFromMail(email) {
  for (let i = 0; i < 30; i++) {
    const list = await fetch(mailpit + "/api/v1/messages", { redirect: "error", signal: AbortSignal.timeout(5000) });
    if (list.ok) {
      const messages = (await list.json()).messages ?? [];
      const msg = messages.find(m => m.To?.some(to => to.Address === email) && m.Subject === "Nomikai Simulator ローカル登録確認");
      if (msg) {
        const response = await fetch(mailpit + "/api/v1/message/" + encodeURIComponent(msg.ID), { redirect: "error", signal: AbortSignal.timeout(5000) });
        check(response.ok);
        const body = await response.json();
        const token = body.HTML?.match(/<strong>\s*(\d{8})\s*<\/strong>/)?.[1];
        check(token);
        return token;
      }
    }
    await delay(1000);
  }
  throw new Error("Local confirmation message not found");
}

let server;
try {
  // 別アプリの既存ポートを使わず、使い捨てのdevサーバーを起動。実キー/実メールは使わない。
  const config = publicConfig();
  phase = "local app port";
  let occupied = false;
  try { await fetch(app, { signal: AbortSignal.timeout(1000) }); occupied = true; } catch { /* not listening */ }
  check(!occupied);
  server = spawn(process.execPath, [resolve(web, "node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "3100"], {
    cwd: web, env: { ...process.env, ...config, OPENAI_API_KEY: "", NEXT_TELEMETRY_DISABLED: "1" }, stdio: "ignore",
  });
  phase = "app startup";
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) break;
    try { const r = await call("/api/auth/me"); if (r.status === 401) { ready = true; break; } } catch { /* startup */ }
    await delay(1000);
  }
  check(ready);
  const email = "registration-" + randomUUID() + "@nomikai.example.invalid";
  const password = "Local-only-" + randomUUID();
  phase = "signup and unconfirmed";
  const registered = await call("/api/auth/register", { email, password });
  check(registered.status === 202 && (await registered.json()).status === "confirmation_required");
  check((await call("/api/auth/me")).status === 401);
  check((await call("/api/auth/profile", { displayName: "本人" })).status === 401);
  console.log("Registration: confirmation required; unconfirmed profile unavailable.");
  phase = "local confirmation email";
  const token = await otpFromMail(email);
  phase = "confirmation and profile";
  const confirmed = await call("/api/auth/confirm", { email, token, displayName: "　本人　" });
  check(confirmed.status === 200);
  const initial = (await confirmed.json()).profile;
  check(initial?.id && initial.displayName === "本人" && initial.status === "active");
  check((await call("/api/auth/me")).status === 200);
  const own = await call("/api/auth/profile");
  check(own.status === 200 && (await own.json()).profile.id === initial.id);
  console.log("Registration: local email confirmed; own unaffiliated profile obtained.");
  phase = "repeated initialization";
  const repeated = await call("/api/auth/profile", { displayName: "変更しない" });
  check(repeated.status === 200);
  const retry = (await repeated.json()).profile;
  check(retry.id === initial.id && retry.displayName === initial.displayName && retry.status === initial.status);
  check((await call("/api/auth/profile", undefined, false)).status === 401);
  console.log("Registration: idempotent initialization; unauthenticated read rejected.");
} catch {
  // AuthやMailpitの本文・確認コード・Cookie・CLI出力をログに出さない。
  console.error("Local registration smoke failed at " + phase + ".");
  process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([new Promise(resolve => server.once("exit", resolve)), delay(5000)]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
}
