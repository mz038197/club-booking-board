import { clubNameError } from "@/board/club-name";
import { assertNotPaused } from "@/server/booking-rules";
import { bookingsOf, bookSlot } from "@/server/bookings";
import { ApiError } from "@/server/http/errors";
import { studentRoute } from "@/server/http/student-route";

export const dynamic = "force-dynamic";

const BAD_BODY = "請求內容必須是 JSON：{ \"slot_id\": \"2026-12-09_13:00-14:00_A101\", \"club\": \"熱舞社\" }";

/** Reads and checks the body; the 社團名稱 comes back trimmed. */
async function bookingFrom(req: Request): Promise<{ slotId: string; club: string }> {
  const body: unknown = await req.json().catch(() => null);
  const { slot_id: slotId, club } = (body ?? {}) as { slot_id?: unknown; club?: unknown };
  if (typeof slotId !== "string") throw new ApiError(400, "INVALID_REQUEST", BAD_BODY);
  if (club !== undefined && club !== null && typeof club !== "string") {
    throw new ApiError(400, "INVALID_REQUEST", "社團名稱（club）必須是文字");
  }
  const error = clubNameError(club ?? "");
  if (error) throw new ApiError(400, error.code, error.message);
  return { slotId, club: (club as string).trim() };
}

/** bookSlot: 預約一個可借格，body 是 `slot_id` 和社團名稱 `club`. */
export const POST = studentRoute("bookSlot", async ({ req, deps, student, session, log }) => {
  const { slotId, club } = await bookingFrom(req);
  log.slotId = slotId;
  const now = deps.now();
  assertNotPaused(session);
  const booking = await bookSlot(deps.db, {
    sessionId: session.id,
    slotId,
    club,
    studentId: student.studentId,
    now,
  });
  return Response.json(booking, { status: 201 });
});

/** listMyBookings: 列出我在我課堂的堂課的預約. */
export const GET = studentRoute("listMyBookings", async ({ deps, student, session }) => {
  const bookings = await bookingsOf(deps.db, session.id, student.studentId);
  return Response.json({ session: { id: session.id, name: session.name }, bookings });
});
