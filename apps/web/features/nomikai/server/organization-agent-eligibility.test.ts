import assert from "node:assert/strict";
import { test } from "node:test";
import { createInMemoryAgentStore } from "./agent-store";
import { canPublishAgentToOrganization } from "./organization-agent-eligibility";

const owner = { userId: "dual-owner-member" };
const a = { id: "company-a", status: "active" } as const;
const b = { id: "company-b", status: "active" } as const;
const aMembership = { organizationId: a.id, userId: owner.userId, status: "active", role: "owner" } as const;
const bMembership = { organizationId: b.id, userId: owner.userId, status: "active", role: "member" } as const;
const agent = { ownerId: owner.userId };
const profile = { displayName: "アオ", speakingStyle: "ゆっくり", alcoholPolicy: "non_alcohol_only" };

test("本人のAgentは有効な所属ごとに利用でき、役割は条件にしない", () => {
  assert.equal(canPublishAgentToOrganization(owner, agent, a, aMembership), true);
  assert.equal(canPublishAgentToOrganization(owner, agent, b, bMembership), true);
  const admin = { userId: "a-admin" };
  const adminMembership = { ...aMembership, userId: admin.userId, role: "admin" };
  assert.equal(canPublishAgentToOrganization(admin, { ownerId: admin.userId }, a, adminMembership), true);
});

test("未認証・未所属・存在しないAgentや会社は許可しない", () => {
  assert.equal(canPublishAgentToOrganization(null, agent, a, aMembership), false);
  assert.equal(canPublishAgentToOrganization({ userId: "" }, agent, a, aMembership), false);
  assert.equal(canPublishAgentToOrganization(owner, agent, a, null), false);
  assert.equal(canPublishAgentToOrganization(owner, null, a, aMembership), false);
  assert.equal(canPublishAgentToOrganization(owner, agent, null, aMembership), false);
  assert.equal(canPublishAgentToOrganization(owner, agent, { ...a, id: "" }, aMembership), false);
});

test("同じ会社の管理者でも他人のAgentを公開できない", () => {
  const admin = { userId: "a-admin" };
  const membership = { ...aMembership, userId: admin.userId, role: "admin" };
  assert.equal(canPublishAgentToOrganization(admin, agent, a, membership), false);
});

test("他人の所属や別会社の所属を対象の会社に流用しない", () => {
  assert.equal(canPublishAgentToOrganization(owner, agent, a, { ...aMembership, userId: "a-admin" }), false);
  assert.equal(canPublishAgentToOrganization(owner, agent, a, bMembership), false);
  assert.equal(canPublishAgentToOrganization(owner, agent, b, aMembership), false);
});

test("停止・アーカイブされた会社、停止・退職した所属を拒否する", () => {
  for (const status of ["suspended", "archived"] as const) {
    assert.equal(canPublishAgentToOrganization(owner, agent, { ...a, status }, aMembership), false);
  }
  for (const status of ["suspended", "left"] as const) {
    assert.equal(canPublishAgentToOrganization(owner, agent, a, { ...aMembership, status }), false);
  }
});

test("退職後も本人設定を編集でき、もう一方の有効所属での利用は継続できる", () => {
  const store = createInMemoryAgentStore();
  const created = store.create(owner, profile);
  assert(created.ok);
  assert.equal(canPublishAgentToOrganization(owner, created.agent, a, aMembership), true);

  const former = { ...aMembership, status: "left" } as const;
  assert.equal(canPublishAgentToOrganization(owner, created.agent, a, former), false);
  const edited = store.update(owner, created.agent.id, { ...profile, displayName: "アオ改" });
  assert(edited.ok);
  assert.deepEqual(store.get(owner, edited.agent.id), edited);
  assert.equal(edited.agent.profile.displayName, "アオ改");
  assert.equal(canPublishAgentToOrganization(owner, edited.agent, a, former), false);
  assert.equal(canPublishAgentToOrganization(owner, edited.agent, b, bMembership), true);
});
