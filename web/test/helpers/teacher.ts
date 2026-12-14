import { TEACHER_COOKIE, signTeacherSession } from "@/server/http/teacher-auth";
import type { Teacher } from "@/server/router-gateway";
import { FAKE_SID } from "@/server/router-gateway/fake";
import type { TestApp } from "./app";

/**
 * A valid teacher session cookie for `app.request(..., { cookies })`, as the
 * login callback would set it. `sid` (the Router Sign-in) defaults to FAKE_SID;
 * `issuedAt` defaults to the app clock.
 */
export function teacherCookie(
  app: TestApp,
  teacher: Teacher,
  { sid = FAKE_SID, issuedAt = app.deps.now() }: { sid?: number; issuedAt?: Date } = {},
): Record<string, string> {
  return { [TEACHER_COOKIE]: signTeacherSession({ teacher, sid }, app.deps.sessionSecret, issuedAt) };
}

/** The `name=value` pairs a response sets, plus each cookie's full Set-Cookie line. */
export function setCookies(res: Response): Record<string, { value: string; line: string }> {
  const out: Record<string, { value: string; line: string }> = {};
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    out[pair.slice(0, eq).trim()] = { value: pair.slice(eq + 1), line };
  }
  return out;
}
