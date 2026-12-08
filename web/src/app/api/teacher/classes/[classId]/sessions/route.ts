import { ApiError } from "@/server/http/errors";
import { CLASS_SESSION_ENDED_NOTICE } from "@/server/http/teacher-auth";
import { classRoute, jsonBody, logAction } from "@/server/http/teacher-route";
import { classSessionChoices, copySession, createSession } from "@/server/sessions";

export const dynamic = "force-dynamic";

const NOT_THIS_CLASS_NOTICE = "這個課堂不是這個班級的課堂";

/**
 * 班級的所有課堂，照開始時間排（ADR 0008）。每個課堂帶 `session_at`、`status`
 * （`upcoming`、`in_progress`、`ended`）和它的堂課（還沒建立時是 null）。
 * 沒有堂課的課堂帶 `copy_source`：複製堂課會複製的堂課，沒有時是 null；已結束的課堂一定是 null.
 */
export const GET = classRoute(async ({ deps, cls }) => {
  const choices = await classSessionChoices(deps.db, cls);
  return Response.json({
    class_sessions: choices.map((c) => ({
      id: c.id,
      name: c.name,
      session_at: c.sessionAt,
      status: c.status,
      session: c.session ? { id: c.session.id, name: c.session.name, slot_count: c.session.slotCount } : null,
      copy_source: c.copySource,
    })),
  });
});

/**
 * 在未開始或進行中的課堂裡建堂課 `{ class_session_id, name?, copy_previous? }`（name 預設為課堂名稱）。
 * `copy_previous: true` → 複製堂課：從同一個班級上一個有堂課的課堂複製（沒有來源 → 400）。
 * 課堂不是這個班級的課堂 → 403 FORBIDDEN；已結束 → 403 CLASS_SESSION_ENDED；課堂已經有堂課 → 409 CONFLICT.
 */
export const POST = classRoute(async (args) => {
  const { req, deps, cls } = args;
  const body = await jsonBody(req);
  const classSessionId = body.class_session_id;
  if (typeof classSessionId !== "number" || !Number.isInteger(classSessionId)) {
    throw new ApiError(400, "INVALID_REQUEST", "class_session_id 必須是課堂 id（整數）");
  }
  if (body.name !== undefined && typeof body.name !== "string") {
    throw new ApiError(400, "INVALID_REQUEST", "堂課名稱必須是文字");
  }
  if (body.copy_previous !== undefined && typeof body.copy_previous !== "boolean") {
    throw new ApiError(400, "INVALID_REQUEST", "copy_previous 必須是 true 或 false");
  }
  const classSession = cls.classSessions.find((s) => s.id === classSessionId);
  if (!classSession) throw new ApiError(403, "FORBIDDEN", NOT_THIS_CLASS_NOTICE);
  if (classSession.status === "ended") throw new ApiError(403, "CLASS_SESSION_ENDED", CLASS_SESSION_ENDED_NOTICE);
  const name = (typeof body.name === "string" ? body.name.trim() : "") || classSession.name;
  if (name.length > 100) throw new ApiError(400, "INVALID_REQUEST", "堂課名稱最多 100 字");

  const input = { classId: cls.id, classSessionId, name };
  const copy = body.copy_previous === true;
  const session = copy
    ? await copySession(deps.db, { ...input, classSessions: cls.classSessions, now: deps.now() })
    : await createSession(deps.db, input);
  await logAction(
    args,
    session.id,
    copy ? "copySession" : "createSession",
    `在課堂「${classSession.name}」${copy ? "複製" : "建立"}堂課「${session.name}」`,
  );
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
