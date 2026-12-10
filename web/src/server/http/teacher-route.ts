import { logAdminAction, type AdminAction } from "../admin-log";
import type { TeacherClass } from "../router-gateway";
import { getDeps, type Deps } from "../deps";
import { sessionById, type Session } from "../sessions";
import { isUuid } from "../uuid";
import { ApiError, handle } from "./errors";
import {
  parseClassId,
  requireClassAccess,
  requireSessionAccess,
  requireSameOrigin,
  requireTeacher,
  type TeacherAccess,
} from "./teacher-auth";

/**
 * Teacher route wrappers. Every teacher endpoint keyed by a 班級 uses `classRoute`;
 * every endpoint keyed by a 堂課 (`/api/teacher/sessions/:id/...`) uses `sessionRoute`.
 * Both answer 401 without a login and 403 FORBIDDEN for a 班級 not in the teacher's 進行中 list,
 * except that `sessionRoute` answers 403 CLASS_SESSION_ENDED when the router says the 堂課's 課堂
 * is not 進行中 (the whole 班級 ended). `sessionRoute` also answers 403 CLASS_SESSION_ENDED 「課堂已結束」 for a 堂課 whose 課堂 is no longer listed,
 * and for a write (any method but GET and HEAD) to a 堂課 whose 課堂 is 已結束: it is read-only (ADR 0008).
 * Both answer 403 FORBIDDEN to a write whose Origin is not this app's public origin (`requireSameOrigin`, VC-75).
 */

type Ctx<P> = { params: Promise<P> };

const READ_METHODS = new Set(["GET", "HEAD"]);

export type ClassRouteArgs = { req: Request; deps: Deps; access: TeacherAccess; cls: TeacherClass };
export type SessionRouteArgs<P> = {
  req: Request;
  deps: Deps;
  access: TeacherAccess;
  session: Session;
  params: P;
};

export function classRoute<P extends { classId: string }>(
  fn: (args: ClassRouteArgs, params: P) => Promise<Response>,
) {
  return handle(async (req: Request, ctx: Ctx<P>) => {
    if (!READ_METHODS.has(req.method)) requireSameOrigin(req);
    const deps = await getDeps();
    const access = await requireTeacher(req, deps);
    const params = await ctx.params;
    const cls = requireClassAccess(access, parseClassId(params.classId));
    return fn({ req, deps, access, cls }, params);
  });
}

/**
 * Loads the 堂課 (404 NOT_FOUND when unknown), then checks that its 課堂 is in the teacher's list (403).
 * GET and HEAD read; every other method writes, and a write to an 已結束 課堂 answers 403 CLASS_SESSION_ENDED.
 */
export function sessionRoute<P extends { id: string }>(
  fn: (args: SessionRouteArgs<P>) => Promise<Response>,
) {
  return handle(async (req: Request, ctx: Ctx<P>) => {
    if (!READ_METHODS.has(req.method)) requireSameOrigin(req);
    const deps = await getDeps();
    const access = await requireTeacher(req, deps);
    const params = await ctx.params;
    const session = isUuid(params.id) ? await sessionById(deps.db, params.id) : null;
    if (!session) throw new ApiError(404, "NOT_FOUND", "找不到這個堂課");
    await requireSessionAccess(access, session, READ_METHODS.has(req.method) ? "read" : "write", deps.gateway);
    return fn({ req, deps, access, session, params });
  });
}

/**
 * Writes one 教師操作紀錄 entry for the logged-in teacher, now. Call it from a teacher
 * route after the action succeeded (refused actions and previews are not logged).
 */
export async function logAction(
  { deps, access }: { deps: Deps; access: TeacherAccess },
  sessionId: string,
  action: AdminAction,
  message: string,
): Promise<void> {
  await logAdminAction(deps.db, { sessionId, at: deps.now(), teacher: access.teacher, action, message });
}

/** The JSON object body of a request; 400 INVALID_REQUEST when it is not one. */
export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ApiError(400, "INVALID_REQUEST", "請求內容必須是 JSON 物件");
  }
  return body as Record<string, unknown>;
}
