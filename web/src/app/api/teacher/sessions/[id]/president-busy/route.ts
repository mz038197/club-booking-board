import { jsonBody, logAction, sessionRoute } from "@/server/http/teacher-route";
import { addPresidentBusy, describePresidentBusy, parsePresidentBusy } from "@/server/president-calendar";

export const dynamic = "force-dynamic";

/**
 * 新增社長有事 `{ date, start?, end?, name }`（不填時段＝整天）→ 201 那一筆
 * `{ id, date, all_day, start, end, name }`；輸入不對 → 400 INVALID_REQUEST.
 */
export const POST = sessionRoute(async (args) => {
  const { req, deps, session } = args;
  const input = parsePresidentBusy(await jsonBody(req));
  const busy = await addPresidentBusy(deps.db, { ...input, sessionId: session.id, now: deps.now() });
  await logAction(args, session.id, "addPresidentBusy", `新增社長有事 ${describePresidentBusy(busy)}`);
  return Response.json(busy, { status: 201 });
});
