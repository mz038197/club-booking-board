import { sessionRoute } from "@/server/http/teacher-route";
import { boardOf } from "@/server/sessions";

export const dynamic = "force-dynamic";

/** 一個堂課：設定與看板（可借清單＋預約狀態、已借者顯示名稱）. */
export const GET = sessionRoute(async ({ deps, session }) => {
  const slots = await boardOf(deps.db, session.id);
  return Response.json({
    session: {
      id: session.id,
      class_id: session.classId,
      class_session_id: session.classSessionId,
      name: session.name,
      paused: session.paused,
      per_student_limit: session.perStudentLimit,
    },
    slots,
  });
});
