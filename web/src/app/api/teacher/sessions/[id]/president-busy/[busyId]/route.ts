import { logAction, sessionRoute } from "@/server/http/teacher-route";
import { deletePresidentBusy, describePresidentBusy } from "@/server/president-calendar";

export const dynamic = "force-dynamic";

/** 刪除社長有事 → 204；這個堂課沒有這一筆 → 404 NOT_FOUND. */
export const DELETE = sessionRoute<{ id: string; busyId: string }>(async (args) => {
  const { deps, session, params } = args;
  const busy = await deletePresidentBusy(deps.db, { sessionId: session.id, busyId: params.busyId });
  await logAction(args, session.id, "deletePresidentBusy", `刪除社長有事 ${describePresidentBusy(busy)}`);
  return new Response(null, { status: 204 });
});
