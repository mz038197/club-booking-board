import { getDeps } from "@/server/deps";
import { handle } from "@/server/http/errors";
import { clearedTeacherSessionCookie, requireSameOrigin } from "@/server/http/teacher-auth";
import { HOME_PATH } from "@/auth/login-paths";

export const dynamic = "force-dynamic";

/**
 * 登出 (POST from the admin header's form): clears the session cookie, then sends the browser
 * to the router's end-session endpoint with a 303. The router ends the Router Sign-in and
 * signs the browser out of Google (router ADR 0114). 403 from another origin (VC-75).
 */
export const POST = handle(async (req: Request) => {
  requireSameOrigin(req);
  const deps = await getDeps();
  const to = deps.gateway.signOutUrl({ postLogoutRedirectUri: new URL(HOME_PATH, req.url).toString() });
  const headers = new Headers({ location: to });
  headers.append("set-cookie", clearedTeacherSessionCookie());
  return new Response(null, { status: 303, headers });
});
