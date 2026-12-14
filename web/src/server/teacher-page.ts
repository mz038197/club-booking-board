import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDeps } from "./deps";
import { ApiError } from "./http/errors";
import {
  CLASS_SESSION_ENDED_NOTICE,
  NOT_YOUR_CLASS_NOTICE,
  outsideClassRefusal,
  TEACHER_COOKIE,
  teacherAccess,
  type TeacherAccess,
} from "./http/teacher-auth";
import type { RouterGateway } from "./router-gateway";
import { loginErrorPath, SESSION_ENDED_PATH } from "@/auth/login-paths";

/**
 * For teacher pages (server components): the signed-in teacher's access, or a redirect
 * that clears the cookie and shows 「請先登入」 on the 首頁 when the cookie is missing, forged
 * or expired, or the router refused the Router Sign-in (router ADR 0114).
 */
export async function requireTeacherPage(): Promise<TeacherAccess> {
  const deps = await getDeps();
  const value = (await cookies()).get(TEACHER_COOKIE)?.value;
  let access: TeacherAccess | null;
  try {
    access = await teacherAccess(value, deps);
  } catch (error) {
    if (error instanceof ApiError && error.code === "ROUTER_UNAVAILABLE") {
      redirect(loginErrorPath("router_unavailable"));
    }
    throw error;
  }
  if (!access) redirect(SESSION_ENDED_PATH);
  return access;
}

/**
 * The title a teacher page (班級頁, 投影監看頁) shows for a 班級 not in the teacher's list,
 * from the same check as the 堂課 routes (`outsideClassRefusal`, ADR 0008): when the page is
 * about a 課堂 that is 已結束, 「課堂已結束」 (the whole 班級 ended); else
 * 「你沒有管理這個班級的權限」. Redirects to the router-unavailable notice when the router
 * cannot say.
 */
export async function outsideClassPageTitle(
  gateway: Pick<RouterGateway, "classSessionStatus">,
  classSessionId: number | null,
): Promise<string> {
  if (classSessionId === null) return NOT_YOUR_CLASS_NOTICE;
  const refusal = await outsideClassRefusal(gateway, classSessionId);
  if (refusal.code === "ROUTER_UNAVAILABLE") redirect(loginErrorPath("router_unavailable"));
  return refusal.code === "CLASS_SESSION_ENDED" ? CLASS_SESSION_ENDED_NOTICE : NOT_YOUR_CLASS_NOTICE;
}
