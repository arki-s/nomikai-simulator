import { randomUUID } from "node:crypto";
import { parseAvatarProfile, type AvatarProfile, type AvatarProfileResult } from "../avatar-profile";

type Actor = Readonly<{ userId: string }> | null;
type Agent = Readonly<{ id: string; ownerId: string; profile: AvatarProfile }>;
type Success = { ok: true; agent: Agent };
type AccessFailure = { ok: false; error: "unauthenticated" | "not_found" };
type InvalidProfile = { ok: false; error: "invalid_profile"; fields: Extract<AvatarProfileResult, { ok: false }>["errors"] };

export function createInMemoryAgentStore() {
  // 認証済みの本人IDは呼び出し元から受け取り、入力されたプロフィールからは取得しない。
  // 所属や役割は本人の私有設定にアクセスする条件にしない。
  const agents = new Map<string, Agent>();

  function snapshot(agent: Agent): Success {
    // 呼び出し元と保存データで参照を共有しない。
    return { ok: true, agent: { ...agent, profile: { ...agent.profile } } };
  }

  function get(actor: Actor, id: string): Success | AccessFailure {
    if (!actor?.userId) return { ok: false, error: "unauthenticated" };
    const agent = agents.get(id);
    // 他人の設定が存在するかどうかも返さない。
    return agent?.ownerId === actor.userId
      ? snapshot(agent)
      : { ok: false, error: "not_found" };
  }

  function create(actor: Actor, input: unknown): Success | AccessFailure | InvalidProfile {
    if (!actor?.userId) return { ok: false, error: "unauthenticated" };
    const result = parseAvatarProfile(input);
    if (!result.ok) return { ok: false, error: "invalid_profile", fields: result.errors };
    const agent = { id: randomUUID(), ownerId: actor.userId, profile: result.profile };
    agents.set(agent.id, agent);
    return snapshot(agent);
  }

  function update(actor: Actor, id: string, input: unknown): Success | AccessFailure | InvalidProfile {
    const current = get(actor, id);
    if (!current.ok) return current;
    const result = parseAvatarProfile(input);
    if (!result.ok) return { ok: false, error: "invalid_profile", fields: result.errors };
    // プロフィールだけを更新し、Agent IDと所有者は維持する。
    const agent = { ...current.agent, profile: result.profile };
    agents.set(id, agent);
    return snapshot(agent);
  }

  return { create, get, update };
}
