import { getRequestAuth } from "@/features/auth/server/request-auth";
import { currentUserResponse } from "@/features/auth/server/session";

export const runtime = "nodejs";

// 本人確認用の小さな入口。ID・役割をリクエストから受け付けない。
export async function GET() {
  return currentUserResponse(await getRequestAuth());
}
