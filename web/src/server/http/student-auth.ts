import type { Deps } from "../deps";
import { sessionOfClassSession, type Session } from "../sessions";
import type { Student } from "../router-gateway";
import { ApiError } from "./errors";

export const NO_SESSION_NOTICE = "老師還沒開放預約";
export const ROUTER_UNAVAILABLE_NOTICE = "身分驗證服務暫時無法使用，請稍後再試";

function bearerKey(req: Request): string | null {
  const header = req.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Who is calling: checks the `Authorization: Bearer <課堂金鑰>` with the
 * router gateway. Throws 401 UNAUTHORIZED / 403 NOT_A_STUDENT / 503 ROUTER_UNAVAILABLE.
 */
export async function requireStudent(req: Request, deps: Deps): Promise<Student> {
  const check = await deps.gateway.checkStudentKey(bearerKey(req));
  if (check.ok) return check.student;
  switch (check.reason) {
    case "unavailable":
      throw new ApiError(503, "ROUTER_UNAVAILABLE", ROUTER_UNAVAILABLE_NOTICE);
    case "not_a_student":
      throw new ApiError(403, "NOT_A_STUDENT", check.message);
    default:
      throw new ApiError(401, "UNAUTHORIZED", check.message);
  }
}

/** The 堂課 of the student's 課堂 (their key's `class_session_id`); 403 BOOKING_CLOSED when it has none. */
export async function requireSessionOfStudent(student: Student, deps: Deps): Promise<Session> {
  const session = await sessionOfClassSession(deps.db, student.classSessionId);
  if (!session) throw new ApiError(403, "BOOKING_CLOSED", NO_SESSION_NOTICE);
  return session;
}
