import { handle } from "@/server/http/errors";
import { clearedTeacherSessionCookie } from "@/server/http/teacher-auth";
import { LOGIN_REQUIRED_PATH } from "@/auth/login-paths";

export const dynamic = "force-dynamic";

/**
 * Where a teacher page sends a teacher who is not signed in, or whose Router Sign-in the router
 * refused (router ADR 0114). A page cannot change cookies, so this route clears the teacher
 * cookie, then shows 「請先登入」 on the 首頁.
 */
export const GET = handle(async (req: Request) => {
  const headers = new Headers({ location: new URL(LOGIN_REQUIRED_PATH, req.url).toString() });
  headers.append("set-cookie", clearedTeacherSessionCookie());
  return new Response(null, { status: 303, headers });
});
