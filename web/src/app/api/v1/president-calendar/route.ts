import { studentRoute } from "@/server/http/student-route";
import { parseDateRange, presidentCalendarOf } from "@/server/president-calendar";

export const dynamic = "force-dynamic";

/** getPresidentCalendar: 我課堂的堂課的社長行事曆（唯讀；暫停時也可以查）；from、to 可限定日期範圍. */
export const GET = studentRoute("getPresidentCalendar", async ({ req, deps, session }) => {
  const range = parseDateRange(new URL(req.url).searchParams);
  const busy = await presidentCalendarOf(deps.db, session.id, range);
  return Response.json({ session: { id: session.id, name: session.name }, busy });
});
