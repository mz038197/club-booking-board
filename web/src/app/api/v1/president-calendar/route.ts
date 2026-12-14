import { studentRoute } from "@/server/http/student-route";
import { presidentCalendarOf } from "@/server/president-calendar";

export const dynamic = "force-dynamic";

/** getPresidentCalendar: 我課堂的堂課的社長行事曆（唯讀；暫停時也可以查）. */
export const GET = studentRoute("getPresidentCalendar", async ({ deps, session }) => {
  const busy = await presidentCalendarOf(deps.db, session.id);
  return Response.json({ session: { id: session.id, name: session.name }, busy });
});
