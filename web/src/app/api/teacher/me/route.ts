import { getDeps } from "@/server/deps";
import { handle } from "@/server/http/errors";
import { requireTeacher } from "@/server/http/teacher-auth";

export const dynamic = "force-dynamic";

/** The signed-in teacher and the 進行中 班級 (with 進行中 課堂) they may manage (from the router, cached 60 s). */
export const GET = handle(async (req: Request) => {
  const access = await requireTeacher(req, await getDeps());
  return Response.json({
    teacher: { user_id: access.teacher.userId, display_name: access.teacher.displayName },
    is_admin: access.isAdmin,
    classes: access.classes.map((c) => ({ id: c.id, name: c.name, class_sessions: c.classSessions })),
  });
});
