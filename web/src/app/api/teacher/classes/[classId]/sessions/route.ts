import { ApiError } from "@/server/http/errors";
import { classRoute, jsonBody, logAction } from "@/server/http/teacher-route";
import { createSession, sessionsOfClassSessions } from "@/server/sessions";

export const dynamic = "force-dynamic";

const NOT_IN_PROGRESS_NOTICE = "這個課堂不是這個班級進行中的課堂";

/** 班級的進行中課堂（router 回答的順序），每個課堂帶它的堂課（還沒建立時是 null）. */
export const GET = classRoute(async ({ deps, cls }) => {
  const sessions = await sessionsOfClassSessions(
    deps.db,
    cls.classSessions.map((s) => s.id),
  );
  return Response.json({
    class_sessions: cls.classSessions.map((cs) => {
      const s = sessions.find((x) => x.classSessionId === cs.id);
      return {
        id: cs.id,
        name: cs.name,
        session: s ? { id: s.id, name: s.name, slot_count: s.slotCount } : null,
      };
    }),
  });
});

/**
 * 在進行中的課堂裡建堂課 `{ class_session_id, name? }`（name 預設為課堂名稱）。
 * 課堂不是這個班級進行中的課堂 → 403；課堂已經有堂課 → 409 CONFLICT.
 */
export const POST = classRoute(async (args) => {
  const { req, deps, cls } = args;
  const body = await jsonBody(req);
  const classSessionId = body.class_session_id;
  if (typeof classSessionId !== "number" || !Number.isInteger(classSessionId)) {
    throw new ApiError(400, "INVALID_REQUEST", "class_session_id 必須是課堂 id（整數）");
  }
  if (body.name !== undefined && typeof body.name !== "string") {
    throw new ApiError(400, "INVALID_REQUEST", "堂課名稱必須是文字（100 字以內）");
  }
  const classSession = cls.classSessions.find((s) => s.id === classSessionId);
  if (!classSession) throw new ApiError(403, "FORBIDDEN", NOT_IN_PROGRESS_NOTICE);
  const name = (typeof body.name === "string" ? body.name.trim() : "") || classSession.name;
  if (name.length > 100) throw new ApiError(400, "INVALID_REQUEST", "堂課名稱必須是文字（100 字以內）");

  const session = await createSession(deps.db, { classId: cls.id, classSessionId, name });
  await logAction(args, session.id, "createSession", `在課堂「${classSession.name}」建立堂課「${session.name}」`);
  return Response.json(
    {
      session: {
        id: session.id,
        class_id: session.classId,
        class_session_id: session.classSessionId,
        name: session.name,
      },
    },
    { status: 201 },
  );
});
