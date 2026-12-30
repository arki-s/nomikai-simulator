import { getRequestAuthConfig } from "@/features/auth/server/request-auth";
import { createRegistrationClient, localRegistrationConfig, register, unavailable } from "@/features/auth/server/registration";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const config = getRequestAuthConfig();
  if (!localRegistrationConfig(config)) return unavailable();
  return register(request, createRegistrationClient(config));
}
