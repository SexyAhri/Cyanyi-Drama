import { NextResponse } from "next/server";
import { normalizeAuthRedirect } from "@/lib/auth/redirect";
import { publicAppOrigin } from "@/lib/server/production-environment";
import { attachSessionCookie } from "@/lib/server/auth";
import {
  clearOAuthStateCookieHeader,
  completeOAuthFlow,
  isOAuthProvider,
} from "@/lib/server/oauth";

export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
) {
  const { provider } = await context.params;
  const origin = publicAppOrigin() ?? request.url;
  let response: Response;
  if (!isOAuthProvider(provider)) {
    response = NextResponse.redirect(
      new URL("/login?oauth_error=unknown_provider", origin), 302,
    );
  } else {
    try {
      const result = await completeOAuthFlow(provider, request);
      response = attachSessionCookie(
        NextResponse.redirect(new URL(normalizeAuthRedirect(result.redirectPath), origin), 302),
        result.sessionId,
      );
    } catch (error) {
      const code = oauthErrorCode(error);
      response = NextResponse.redirect(
        new URL(`/login?oauth_error=${code}`, origin), 302,
      );
    }
  }
  const stateCookie = clearOAuthStateCookieHeader(request);
  if (stateCookie) response.headers.append("Set-Cookie", stateCookie);
  return response;
}

function oauthErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : "oauth_failed";
  if (message.startsWith("LINUXDO_TRUST_LEVEL_LOW")) return "trust_level_low";
  if (message === "REGISTRATION_DISABLED") return "registration_disabled";
  if (message === "OAUTH_STATE_INVALID") return "state_invalid";
  if (message === "OAUTH_PROVIDER_ALREADY_BOUND") return "already_bound";
  return "oauth_failed";
}
