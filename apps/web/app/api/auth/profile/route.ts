import { getRequestAuth } from "@/features/auth/server/request-auth";
import { getProfile, retryProfile } from "@/features/auth/server/registration";

export const runtime = "nodejs";

export async function GET() {
  return getProfile(await getRequestAuth());
}

export async function POST(request: Request) {
  return retryProfile(request, getRequestAuth);
}
