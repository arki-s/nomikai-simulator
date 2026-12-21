import assert from "node:assert/strict";
import { test } from "node:test";
import { createInMemoryAgentStore } from "./agent-store";

const owner = { userId: "owner" };
const profile = { displayName: "アオ", speakingStyle: "", alcoholPolicy: "non_alcohol_only" };

test("未所属の本人は2体を作成・取得し、片方だけ更新できる", () => {
  const store = createInMemoryAgentStore();
  const first = store.create(owner, profile);
  const second = store.create(owner, { ...profile, displayName: "キイロ" });
  assert(first.ok && second.ok);
  assert.notEqual(first.agent.id, second.agent.id);
  assert.equal(first.agent.ownerId, owner.userId);
  assert.deepEqual(store.get(owner, first.agent.id), first);
  assert.deepEqual(store.get(owner, second.agent.id), second);

  const edited = { ...profile, speakingStyle: "ゆっくり" };
  const expected = { ok: true, agent: { ...first.agent, profile: edited } };
  assert.deepEqual(store.update(owner, first.agent.id, edited), expected);
  assert.deepEqual(store.get(owner, first.agent.id), expected);
  assert.deepEqual(store.get(owner, second.agent.id), second);
});

test("未認証では作成・取得・更新ができない", () => {
  const store = createInMemoryAgentStore();
  const agent = store.create(owner, profile);
  assert(agent.ok);
  const denied = { ok: false, error: "unauthenticated" };
  assert.deepEqual(store.create(null, profile), denied);
  assert.deepEqual(store.get(null, agent.agent.id), denied);
  assert.deepEqual(store.update(null, agent.agent.id, { ...profile, displayName: "変更" }), denied);
  assert.deepEqual(store.get(owner, agent.agent.id), agent);
});

test("同僚・管理者・別会社の利用者に私有設定を返さず、更新もしない", () => {
  const store = createInMemoryAgentStore();
  const agent = store.create(owner, profile);
  assert(agent.ok);
  const others = [
    { userId: "colleague", organizationId: "company-a", role: "member" },
    { userId: "administrator", organizationId: "company-a", role: "admin" },
    { userId: "other-company", organizationId: "company-b", role: "member" },
  ];
  const absent = { ok: false, error: "not_found" };
  for (const actor of others) {
    assert.deepEqual(store.get(actor, agent.agent.id), absent);
    assert.deepEqual(store.get(actor, "unknown"), absent);
    assert.deepEqual(store.update(actor, agent.agent.id, { ...profile, displayName: "変更" }), absent);
  }
  assert.deepEqual(store.get(owner, agent.agent.id), agent);
});

test("プロフィールから所有者を指定・変更できず、保存値も変わらない", () => {
  const store = createInMemoryAgentStore();
  const invalid = { ok: false, error: "invalid_profile", fields: { input: "invalid" } };
  const input = { ...profile, displayName: "変更", ownerId: "other" };
  assert.deepEqual(store.create(owner, input), invalid);
  const agent = store.create(owner, profile);
  assert(agent.ok);
  assert.deepEqual(store.update(owner, agent.agent.id, input), invalid);
  assert.deepEqual(store.get(owner, agent.agent.id), agent);
});

test("返却値を書き換えてもインメモリの保存値は変わらない", () => {
  const store = createInMemoryAgentStore();
  const agent = store.create(owner, profile);
  assert(agent.ok);
  const result = store.get(owner, agent.agent.id);
  assert(result.ok);
  result.agent.profile.displayName = "変更";
  assert.deepEqual(store.get(owner, agent.agent.id), agent);
});
