import assert from "node:assert/strict";
import test from "node:test";
import { createFixtureAdmin, createFixtureClient, ensureFixtures, FIXTURES, FIXTURE_PASSWORD, readLocalConfig, verifyFixtures } from "./local-auth-fixtures.mjs";

const status = { API_URL: "http://127.0.0.1:54321", PUBLISHABLE_KEY: "sb_publishable_fixture", SECRET_KEY: "sb_secret_fixture" };

function user(fixture) {
  return { id: fixture.id, email: fixture.email, role: "authenticated",
    email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: { nomikai_fixture: "nomikai-local-auth-fixture-v1" } };
}

test("local config refuses remote URL, alternate port, missing/legacy keys", () => {
  assert.deepEqual(readLocalConfig(status), { url: status.API_URL, publishableKey: status.PUBLISHABLE_KEY, secretKey: status.SECRET_KEY });
  for (const patch of [
    { API_URL: "https://example.invalid" }, { API_URL: "http://127.0.0.1:9999" },
    { API_URL: "http://localhost:54321" }, { PUBLISHABLE_KEY: "sb_secret_fixture" },
    { SECRET_KEY: undefined }, { SECRET_KEY: "legacy" },
  ]) assert.throws(() => readLocalConfig({ ...status, ...patch }), /Expected/);
  assert.throws(() => createFixtureClient({ url: status.API_URL, publishableKey: status.SECRET_KEY }), /publishable/);
  assert.throws(() => createFixtureAdmin({ url: status.API_URL, secretKey: status.PUBLISHABLE_KEY }), /secret/);
});

test("five distinct fixed Auth identities; reexecution creates none", async () => {
  assert.equal(new Set(FIXTURES.map(f => f.id)).size, 5);
  assert.equal(new Set(FIXTURES.map(f => f.email)).size, 5);
  assert.ok(FIXTURES.every(f => f.email.endsWith(".invalid")));
  const db = new Map();
  const admin = {
    async getUserById(id) {
      return db.has(id) ? { data: { user: db.get(id) }, error: null } : { error: { status: 404 } };
    },
    async createUser(attrs) {
      const f = FIXTURES.find(f => f.id === attrs.id);
      assert.ok(f);
      assert.equal(attrs.email, f.email);
      assert.equal(attrs.password, FIXTURE_PASSWORD);
      assert.equal(attrs.email_confirm, true);
      assert.equal(attrs.role, undefined);
      assert.deepEqual(attrs.app_metadata, { nomikai_fixture: "nomikai-local-auth-fixture-v1" });
      assert.ok(!db.has(f.id));
      db.set(f.id, user(f));
      return { data: { user: db.get(f.id) }, error: null };
    },
  };
  assert.equal(await ensureFixtures(admin), 5);
  assert.equal(await ensureFixtures(admin), 0);
  assert.equal(db.size, 5);
});

test("existing mismatched fixture is not overwritten; non-404 lookup fails", async () => {
  const f = FIXTURES[0];
  await assert.rejects(ensureFixtures({
    getUserById: async () => ({ data: { user: { ...user(f), app_metadata: {} } }, error: null }),
    createUser: async () => assert.fail("must not create or replace an existing user"),
  }), /identity conflict/);
  await assert.rejects(ensureFixtures({
    getUserById: async () => ({ error: { status: 503 } }),
    createUser: async () => assert.fail("must not create after lookup failure"),
  }), /lookup failed/);
});

test("fresh ordinary clients verify all identities, sign out, leave anonymous session unchanged", async () => {
  const logins = [];
  let clients = 0;
  await verifyFixtures(() => {
    clients++;
    let current = null;
    return { auth: {
      getSession: async () => ({ data: { session: current ? {} : null }, error: null }),
      signInWithPassword: async ({ email, password }) => {
        assert.equal(password, FIXTURE_PASSWORD);
        const f = FIXTURES.find(f => f.email === email);
        current = user(f);
        logins.push(email);
        return { data: { session: {}, user: current }, error: null };
      },
      getUser: async () => ({ data: { user: current }, error: null }),
      signOut: async ({ scope }) => {
        assert.equal(scope, "local");
        current = null;
        return { error: null };
      },
    } };
  });
  assert.equal(clients, 6);
  assert.deepEqual(logins, FIXTURES.map(f => f.email));
});

test("real SDK anonymous client has no session without an Auth request", async () => {
  const c = createFixtureClient(readLocalConfig(status));
  const { data, error } = await c.auth.getSession();
  assert.equal(error, null);
  assert.equal(data.session, null);
});

test("real SDK uses local admin calls only for setup and public key for ordinary sessions", async (t) => {
  const config = readLocalConfig(status);
  const saved = new Map();
  let adminCreates = 0;
  let normalLogins = 0;
  let normalLogouts = 0;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    assert.equal(url.origin, status.API_URL);
    assert.equal(init.redirect, "error");
    if (url.pathname.startsWith("/auth/v1/admin/users")) {
      assert.equal(headers.get("apikey"), config.secretKey);
      if (init.method === "GET") {
        const found = saved.get(url.pathname.split("/").at(-1));
        return found ? Response.json(found) : Response.json({ code: "user_not_found", msg: "not found" }, { status: 404 });
      }
      assert.equal(init.method, "POST");
      const attrs = JSON.parse(init.body);
      const f = FIXTURES.find(f => f.id === attrs.id);
      assert.equal(attrs.email, f.email);
      assert.equal(attrs.email_confirm, true);
      assert.equal(attrs.password, FIXTURE_PASSWORD);
      assert.deepEqual(attrs.app_metadata, { nomikai_fixture: "nomikai-local-auth-fixture-v1" });
      assert.ok(!saved.has(f.id));
      const u = user(f);
      saved.set(f.id, u);
      adminCreates++;
      return Response.json(u);
    }
    assert.equal(headers.get("apikey"), config.publishableKey);
    if (url.pathname === "/auth/v1/token") {
      assert.equal(url.searchParams.get("grant_type"), "password");
      const { email, password } = JSON.parse(init.body);
      const f = FIXTURES.find(f => f.email === email);
      assert.equal(password, FIXTURE_PASSWORD);
      const u = saved.get(f.id);
      normalLogins++;
      return Response.json({ access_token: "fixture-" + f.id, refresh_token: "fixture-refresh-" + f.id,
        token_type: "bearer", expires_in: 3600, user: u });
    }
    const id = headers.get("authorization")?.replace("Bearer fixture-", "");
    assert.ok(saved.has(id));
    if (url.pathname === "/auth/v1/user") return Response.json(saved.get(id));
    if (url.pathname === "/auth/v1/logout") {
      assert.equal(url.searchParams.get("scope"), "local");
      normalLogouts++;
      return new Response(null, { status: 204 });
    }
    assert.fail("unexpected fixture API call");
  });
  const admin = createFixtureAdmin(config);
  assert.equal(await ensureFixtures(admin), 5);
  assert.equal(await ensureFixtures(admin), 0);
  await verifyFixtures(() => createFixtureClient(config));
  assert.equal(saved.size, 5);
  assert.equal(adminCreates, 5);
  assert.equal(normalLogins, 5);
  assert.equal(normalLogouts, 5);
});
