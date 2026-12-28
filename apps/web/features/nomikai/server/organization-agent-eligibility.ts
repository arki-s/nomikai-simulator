type Actor = Readonly<{ userId: string }> | null;
type AgentIdentity = Readonly<{ ownerId: string }>;
type Organization = Readonly<{ id: string; status: "active" | "suspended" | "archived" }>;
type Membership = Readonly<{
  organizationId: string;
  userId: string;
  status: "active" | "suspended" | "left";
}>;

// 認証済み本人と、サーバーが取得した対象Agent・会社・所属の情報だけで判定する。
// 私有設定の読み書きとは別の条件。公開内容の決定や飲み会への参加承諾はここでは行わない。
export function canPublishAgentToOrganization(
  actor: Actor,
  agent: AgentIdentity | null,
  organization: Organization | null,
  membership: Membership | null,
): boolean {
  if (!actor?.userId || !agent || !organization?.id || !membership) return false;

  return agent.ownerId === actor.userId
    && organization.status === "active"
    && membership.userId === actor.userId
    && membership.organizationId === organization.id
    && membership.status === "active";
}
