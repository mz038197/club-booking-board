import { createHmac, timingSafeEqual } from "node:crypto";
import type { Deps } from "../deps";
import type { ClassSessionRef, RouterGateway, Teacher, TeacherClass } from "../router-gateway";
import { CLASS_SESSION_ENDED_NOTICE } from "@/client/api-answer";
import { publicBaseUrl } from "../public-urls";
import { ApiError } from "./errors";
import { redirect } from "./redirect";
import { ROUTER_UNAVAILABLE_NOTICE } from "./student-auth";

/**
 * Signed teacher session: `<base64url JSON {uid,name,sid,exp}>.<base64url HMAC-SHA256>`.
 * The cookie has no Max-Age: it closes with the browser (ADR 0003). The Router Sign-in (`sid`)
 * sets the real limit, through Teacher Classes; `exp` only bounds a cookie while the router is down.
 */
export const TEACHER_COOKIE = "cbb_teacher";
const TEACHER_COOKIE_LIMIT_SECONDS = 12 * 60 * 60;

export const LOGIN_REQUIRED_NOTICE = "請先登入教師後台";
export const WRONG_ORIGIN_NOTICE = "請從本站的教師後台操作";
export const NOT_YOUR_CLASS_NOTICE = "你沒有管理這個班級的權限";
export { CLASS_SESSION_ENDED_NOTICE };

/** What a teacher request may touch, decided per request by the router (cached 60 s). */
export type TeacherAccess = {
  teacher: Teacher;
  isAdmin: boolean;
  classes: TeacherClass[];
};

const MIN_SECRET_LENGTH = 32;

/** Each cookie kind signs with its own key derived from the one secret, so they cannot be swapped. */
export const TEACHER_COOKIE_PURPOSE = "club-teacher-cookie";
export const LOGIN_COOKIE_PURPOSE = "club-login-cookie";
export type CookiePurpose = typeof TEACHER_COOKIE_PURPOSE | typeof LOGIN_COOKIE_PURPOSE;

function signature(data: string, secret: string, purpose: CookiePurpose): Buffer {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`CLUB_TEACHER_COOKIE_SECRET must be set (at least ${MIN_SECRET_LENGTH} characters).`);
  }
  const key = createHmac("sha256", secret).update(purpose).digest();
  return createHmac("sha256", key).update(data).digest();
}

/** `payload.signature`, both base64url, signed with the key of this cookie kind. */
export function seal(payload: Record<string, unknown>, secret: string, purpose: CookiePurpose): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${signature(body, secret, purpose).toString("base64url")}`;
}

/** The payload of a value made by `seal` with the same secret and purpose, or `null`. */
export function unseal(
  value: string | undefined,
  secret: string,
  purpose: CookiePurpose,
): Record<string, unknown> | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot <= 0) return null;
  const body = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), "base64url");
  const expected = signature(body, secret, purpose);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A signed-in teacher and the Router Sign-in (`sid` of the ID token) that signed them in (router ADR 0114). */
export type TeacherSignIn = { teacher: Teacher; sid: number };

/** The session cookie value for a teacher who just signed in at `issuedAt`. */
export function signTeacherSession({ teacher, sid }: TeacherSignIn, secret: string, issuedAt: Date): string {
  const exp = Math.floor(issuedAt.getTime() / 1000) + TEACHER_COOKIE_LIMIT_SECONDS;
  return seal({ uid: teacher.userId, name: teacher.displayName, sid, exp }, secret, TEACHER_COOKIE_PURPOSE);
}

/**
 * The signed-in teacher and their Router Sign-in, or `null` when the cookie is missing, forged
 * or expired. A cookie with no `sid` (made before router ADR 0114) counts as signed out.
 */
export function readTeacherSession(value: string | undefined, secret: string, now: Date): TeacherSignIn | null {
  const claims = unseal(value, secret, TEACHER_COOKIE_PURPOSE);
  if (!claims) return null;
  const { uid, name, sid, exp } = claims;
  if (typeof uid !== "number" || !Number.isInteger(uid) || typeof name !== "string") return null;
  if (typeof sid !== "number" || !Number.isInteger(sid)) return null;
  if (typeof exp !== "number" || now.getTime() / 1000 >= exp) return null;
  return { teacher: { userId: uid, displayName: name }, sid };
}

/** `maxAge` absent: the cookie closes with the browser. */
export type CookieOptions = { maxAge?: number; path?: string };

/** A Set-Cookie line: always HttpOnly, Secure, SameSite=Lax. */
export function cookieLine(name: string, value: string, { maxAge, path = "/" }: CookieOptions): string {
  const age = maxAge === undefined ? "" : `; Max-Age=${maxAge}`;
  return `${name}=${value}; Path=${path}${age}; HttpOnly; Secure; SameSite=Lax`;
}

/** The teacher cookie after a sign-in: no Max-Age, so it closes with the browser (ADR 0003). */
export function teacherSessionCookie(signIn: TeacherSignIn, deps: Deps): string {
  return cookieLine(TEACHER_COOKIE, signTeacherSession(signIn, deps.sessionSecret, deps.now()), {});
}

export function clearedTeacherSessionCookie(): string {
  return cookieLine(TEACHER_COOKIE, "", { maxAge: 0 });
}

/** Signs the teacher out here: clears the teacher cookie and sends the browser to `to` with a 303. */
export function signOutRedirect(to: URL | string): Response {
  return redirect(to, [clearedTeacherSessionCookie()], 303);
}

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * Who is signed in and which 班級 they may manage, from the session cookie value, asked of
 * Teacher Classes with the cookie's `sid` (router ADR 0114).
 * `null` when not signed in, or when the router refuses (any refusal, `signed_out` included):
 * the caller then clears the cookie. Throws 503 ROUTER_UNAVAILABLE when the router cannot
 * answer; the cookie stays. Pages use this with `cookies()`; route handlers use `requireTeacher`.
 */
export async function teacherAccess(cookieValue: string | undefined, deps: Deps): Promise<TeacherAccess | null> {
  const signIn = readTeacherSession(cookieValue, deps.sessionSecret, deps.now());
  if (!signIn) return null;
  const lookup = await deps.gateway.teacherClasses({ userId: signIn.teacher.userId, sid: signIn.sid });
  if (!lookup.ok && lookup.reason === "unavailable") {
    throw new ApiError(503, "ROUTER_UNAVAILABLE", ROUTER_UNAVAILABLE_NOTICE);
  }
  if (!lookup.ok) return null;
  return { teacher: signIn.teacher, isAdmin: lookup.isAdmin, classes: lookup.classes };
}

/**
 * The signed-in teacher's access; 401 UNAUTHORIZED without a valid cookie or when the router
 * refuses. A 401 clears the teacher cookie: the teacher is signed out here too.
 */
export async function requireTeacher(req: Request, deps: Deps): Promise<TeacherAccess> {
  const access = await teacherAccess(readCookie(req, TEACHER_COOKIE), deps);
  if (!access) {
    throw new ApiError(401, "UNAUTHORIZED", LOGIN_REQUIRED_NOTICE, {
      "set-cookie": clearedTeacherSessionCookie(),
    });
  }
  return access;
}

/**
 * Refuses a teacher write from another origin: 403 FORBIDDEN unless the Origin header is the
 * origin of this app's public URL (PUBLIC_BASE_URL). SameSite=Lax lets every *.vanscoding.com
 * page send the teacher cookie, so this check stops those pages (VC-75).
 */
export function requireSameOrigin(req: Request): void {
  const expected = new URL(publicBaseUrl(process.env, new URL(req.url).origin)).origin;
  if (req.headers.get("origin") !== expected) throw new ApiError(403, "FORBIDDEN", WRONG_ORIGIN_NOTICE);
}

/** Parses a `班級` id path param; 400 INVALID_REQUEST when it is not a positive integer. */
export function parseClassId(raw: string): number {
  if (!/^\d{1,9}$/.test(raw)) throw new ApiError(400, "INVALID_REQUEST", "班級 id 必須是正整數");
  return Number(raw);
}

/**
 * The 班級 when it is in this teacher's 進行中 list; else `null`. The router already
 * lists every 進行中 班級 for an admin, so an admin needs no exception here.
 */
export function managedClass(access: TeacherAccess, classId: number): TeacherClass | null {
  return access.classes.find((c) => c.id === classId) ?? null;
}

/** Like `managedClass`, but throws 403 FORBIDDEN when the teacher may not manage it. */
export function requireClassAccess(access: TeacherAccess, classId: number): TeacherClass {
  const found = managedClass(access, classId);
  if (!found) throw new ApiError(403, "FORBIDDEN", NOT_YOUR_CLASS_NOTICE);
  return found;
}

/**
 * The 班級 and 課堂 of a 堂課 when its 課堂 is in this teacher's list, in any state
 * (ADR 0007, 0008); else `null` (not their 班級, or the 課堂 is no longer listed).
 * `readOnly` is true for an 已結束 課堂: the teacher may look but not change anything.
 */
export function managedClassSession(
  access: TeacherAccess,
  session: { classId: number; classSessionId: number },
): { cls: TeacherClass; classSession: ClassSessionRef; readOnly: boolean } | null {
  const cls = managedClass(access, session.classId);
  const classSession = cls?.classSessions.find((s) => s.id === session.classSessionId);
  return cls && classSession ? { cls, classSession, readOnly: classSession.status === "ended" } : null;
}

/** Whether a 堂課 access is to read it (看板, 名冊, 投影監看) or to change it. */
export type SessionAccessKind = "read" | "write";

/**
 * Why a teacher may not touch a 堂課 whose 班級 is not in their list (ADR 0008). A 班級 that
 * ended as a whole leaves the list, so ask the router about the 課堂: 已結束 → 403
 * CLASS_SESSION_ENDED 「課堂已結束」; 未開始 or 進行中 → 403 FORBIDDEN 「你沒有管理這個班級的權限」;
 * the router cannot say → 503 ROUTER_UNAVAILABLE. Another teacher learns only that a 課堂 ended.
 */
export async function outsideClassRefusal(
  gateway: Pick<RouterGateway, "classSessionStatus">,
  classSessionId: number,
): Promise<ApiError> {
  const status = await gateway.classSessionStatus(classSessionId);
  if (!status.ok) return new ApiError(503, "ROUTER_UNAVAILABLE", ROUTER_UNAVAILABLE_NOTICE);
  return status.status === "ended"
    ? new ApiError(403, "CLASS_SESSION_ENDED", CLASS_SESSION_ENDED_NOTICE)
    : new ApiError(403, "FORBIDDEN", NOT_YOUR_CLASS_NOTICE);
}

/**
 * Like `managedClassSession`, but throws when the teacher may not do `kind`: the
 * `outsideClassRefusal` when the 班級 is not in the teacher's 進行中 list; 403
 * CLASS_SESSION_ENDED 「課堂已結束」 when the 班級 is but its 課堂 is no longer listed, or is
 * 已結束 and `kind` is "write" (ADR 0007, 0008).
 */
export async function requireSessionAccess(
  access: TeacherAccess,
  session: { classId: number; classSessionId: number },
  kind: SessionAccessKind,
  gateway: Pick<RouterGateway, "classSessionStatus">,
): Promise<{ cls: TeacherClass; classSession: ClassSessionRef; readOnly: boolean }> {
  const found = managedClassSession(access, session);
  if (found && !(found.readOnly && kind === "write")) return found;
  if (!managedClass(access, session.classId)) throw await outsideClassRefusal(gateway, session.classSessionId);
  throw new ApiError(403, "CLASS_SESSION_ENDED", CLASS_SESSION_ENDED_NOTICE);
}
