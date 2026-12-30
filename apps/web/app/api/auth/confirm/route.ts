import { getRequestAuthConfig, getRequestClient } from "@/features/auth/server/request-auth";
import { confirm, localRegistrationConfig, unavailable } from "@/features/auth/server/registration";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const config = getRequestAuthConfig();
  if (!localRegistrationConfig(config)) return unavailable();
  try { return await confirm(request, await getRequestClient(config)); }
  catch { return unavailable(); }
}
