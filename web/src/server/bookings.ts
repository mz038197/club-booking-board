import type { BoardPoster } from "@/board/types";
import type { Db } from "./db";
import { isoOf, type RowTime } from "./db/rows";
import { ApiError } from "./http/errors";
import { limitReachedMessage } from "./booking-rules";
import { posterOf, type PosterCols } from "./poster";
import { recordFirstBooking } from "./students";
import { isUuid } from "./uuid";

const FOREIGN_KEY_VIOLATION = "23503";

/** 預約 data access. One 預約 per 可借格 is guaranteed by UNIQUE (session_id, slot_id). */

export type Booking = {
  booking_id: string;
  slot_id: string;
  date: string;
  start: string;
  end: string;
  room: string;
  booked_at: string;
  /** 社團名稱; null for a 預約 made before it was required. */
  club: string | null;
};

type BookingRow = {
  id: string;
  slot_id: string;
  date: string;
  start_time: string;
  end_time: string;
  room: string;
  created_at: RowTime;
  club: string | null;
};

const toBooking = (r: BookingRow): Booking => ({
  booking_id: r.id,
  slot_id: r.slot_id,
  date: r.date,
  start: r.start_time,
  end: r.end_time,
  room: r.room,
  booked_at: isoOf(r.created_at),
  club: r.club,
});

/**
 * Books a 可借格 of a 堂課 for a student.
 * Throws 400 INVALID_SLOT (not a 可借格 of this 堂課) / 409 LIMIT_REACHED (每人上限) / 409 SLOT_TAKEN.
 * The student must already be on the 名冊 (`recordFirstCall`): their row is the per-student lock.
 */
export async function bookSlot(
  db: Db,
  input: { sessionId: string; slotId: string; club: string; studentId: number; now: Date },
): Promise<Booking> {
  const invalidSlot = new ApiError(400, "INVALID_SLOT", "此堂課沒有這個可借格");
  return db.transaction(async (tx) => {
    // FOR KEY SHARE: a teacher's 移除 / 覆寫 (which lock the 可借格 FOR UPDATE) either
    // waits for this 預約 (and then sees it 已借) or deletes first (and we see no 可借格).
    // A 教師保留 is set under FOR UPDATE on the 可借格, so the `held` read here is settled.
    const [found] = await tx.query<{
      date: string;
      start_time: string;
      end_time: string;
      room: string;
      held: boolean;
    }>(
      `SELECT s.date, s.start_time, s.end_time, s.room,
              EXISTS (SELECT 1 FROM slot_holds h WHERE h.session_id = s.session_id AND h.slot_id = s.slot_id) AS held
         FROM slots s WHERE s.session_id = $1 AND s.slot_id = $2 FOR KEY SHARE OF s`,
      [input.sessionId, input.slotId],
    );
    if (!found) throw invalidSlot;
    const { held, ...slot } = found;

    // 每人上限: lock the student's 名冊 row so their simultaneous 預約 count one at a time.
    // Count in a separate statement: under READ COMMITTED it then sees 預約 committed while we waited.
    const locked = await tx.query(
      `SELECT 1 FROM session_students WHERE session_id = $1 AND student_id = $2 FOR UPDATE`,
      [input.sessionId, input.studentId],
    );
    if (locked.length === 0) throw new Error("bookSlot: student is not on the 堂課's 名冊 (recordFirstCall first)");
    const [limits] = await tx.query<{ per_student_limit: number; booked: number | string }>(
      `SELECT se.per_student_limit,
              (SELECT count(*) FROM bookings b WHERE b.session_id = se.id AND b.student_id = $2) AS booked
         FROM sessions se WHERE se.id = $1`,
      [input.sessionId, input.studentId],
    );
    if (Number(limits.booked) >= limits.per_student_limit) {
      throw new ApiError(409, "LIMIT_REACHED", limitReachedMessage(limits.per_student_limit));
    }

    const slotTaken = new ApiError(409, "SLOT_TAKEN", "這個可借格已經被借走了，請換一格");
    // 教師保留 is 已借 to students (ADR 0006).
    if (held) throw slotTaken;

    let row: { id: string; created_at: RowTime; club: string | null } | undefined;
    try {
      [row] = await tx.query<{ id: string; created_at: RowTime; club: string | null }>(
        `INSERT INTO bookings (session_id, slot_id, student_id, created_at, club) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (session_id, slot_id) DO NOTHING
         RETURNING id, created_at, club`,
        [input.sessionId, input.slotId, input.studentId, input.now, input.club],
      );
    } catch (error) {
      // The 可借格 vanished under us (foreign key to slots): treat as not a 可借格.
      if ((error as { code?: unknown }).code === FOREIGN_KEY_VIOLATION) throw invalidSlot;
      throw error;
    }
    if (!row) throw slotTaken;
    await recordFirstBooking(tx, input.sessionId, input.studentId, input.now);
    return toBooking({ ...slot, ...row, slot_id: input.slotId });
  });
}

/**
 * Cancels a student's own 預約 in a 堂課; returns its slot_id.
 * Throws 404 NOT_FOUND (no such 預約 in this 堂課) / 403 NOT_OWNER.
 */
export async function cancelBooking(
  db: Db,
  input: {
    sessionId: string;
    bookingId: string;
    studentId: number;
    /** Called with the 預約's slot_id once found (before the owner check). */
    onFound?: (slotId: string) => void;
  },
): Promise<string> {
  const notFound = new ApiError(404, "NOT_FOUND", "找不到這筆預約");
  if (!isUuid(input.bookingId)) throw notFound;
  return db.transaction(async (tx) => {
    const [row] = await tx.query<{ slot_id: string; student_id: number }>(
      `SELECT slot_id, student_id FROM bookings WHERE id = $1 AND session_id = $2 FOR UPDATE`,
      [input.bookingId, input.sessionId],
    );
    if (!row) throw notFound;
    input.onFound?.(row.slot_id);
    if (row.student_id !== input.studentId) {
      throw new ApiError(403, "NOT_OWNER", "只能取消自己的預約");
    }
    await tx.query(`DELETE FROM bookings WHERE id = $1`, [input.bookingId]);
    return row.slot_id;
  });
}

/** A 預約 as the teacher sees it: with the student and their latest 顯示名稱. */
export type SessionBooking = Booking & { student_id: number; display_name: string };

/** Every 預約 of a 堂課, in board order. */
export async function sessionBookingsOf(db: Db, sessionId: string): Promise<SessionBooking[]> {
  const rows = await db.query<BookingRow & { student_id: number; display_name: string }>(
    `SELECT b.id, b.slot_id, s.date, s.start_time, s.end_time, s.room, b.created_at, b.club,
            b.student_id, st.display_name
       FROM bookings b
       JOIN slots s ON s.session_id = b.session_id AND s.slot_id = b.slot_id
       JOIN students st ON st.student_id = b.student_id
      WHERE b.session_id = $1
      ORDER BY s.date, s.start_time, s.room`,
    [sessionId],
  );
  return rows.map((r) => ({ ...toBooking(r), student_id: r.student_id, display_name: r.display_name }));
}

/**
 * 強制取消: the teacher deletes any 預約 of the 堂課 (no owner check).
 * Returns what was cancelled; throws 404 NOT_FOUND (no such 預約 in this 堂課).
 */
export async function forceCancelBooking(
  db: Db,
  input: { sessionId: string; bookingId: string },
): Promise<{ slotId: string; studentId: number; displayName: string }> {
  if (!isUuid(input.bookingId)) throw new ApiError(404, "NOT_FOUND", "找不到這筆預約");
  const [row] = await db.query<{ slot_id: string; student_id: number; display_name: string }>(
    `DELETE FROM bookings b USING students st
      WHERE b.id = $1 AND b.session_id = $2 AND st.student_id = b.student_id
      RETURNING b.slot_id, b.student_id, st.display_name`,
    [input.bookingId, input.sessionId],
  );
  if (!row) throw new ApiError(404, "NOT_FOUND", "找不到這筆預約");
  return { slotId: row.slot_id, studentId: row.student_id, displayName: row.display_name };
}

/** One of 我的預約: the 預約 plus its 海報 (null when none is pinned). */
export type MyBooking = Booking & { poster: BoardPoster | null };

/** 我的預約: a student's 預約 in a 堂課, in board order, each with its 海報. */
export async function bookingsOf(db: Db, sessionId: string, studentId: number): Promise<MyBooking[]> {
  const rows = await db.query<BookingRow & PosterCols>(
    `SELECT b.id, b.slot_id, s.date, s.start_time, s.end_time, s.room, b.created_at, b.club,
            p.title AS poster_title, p.body AS poster_body
       FROM bookings b
       JOIN slots s ON s.session_id = b.session_id AND s.slot_id = b.slot_id
       LEFT JOIN posters p ON p.booking_id = b.id
      WHERE b.session_id = $1 AND b.student_id = $2
      ORDER BY s.date, s.start_time, s.room`,
    [sessionId, studentId],
  );
  return rows.map((r) => ({ ...toBooking(r), poster: posterOf(r) }));
}
