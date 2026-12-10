import { handle } from "@/server/http/errors";
import { clearedTeacherSessionCookie, requireSameOrigin } from "@/server/http/teacher-auth";
import { HOME_PATH } from "@/auth/login-paths";

export const dynamic = "force-dynamic";

/** 登出: clears the session cookie (POST from the admin header's form). 403 from another origin (VC-75). */
export const POST = handle(async (req: Request) => {
  requireSameOrigin(req);
  const headers = new Headers({ location: new URL(HOME_PATH, req.url).toString() });
  headers.append("set-cookie", clearedTeacherSessionCookie());
  return new Response(null, { status: 303, headers });
});
