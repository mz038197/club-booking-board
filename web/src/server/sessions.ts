import type { BoardSlot } from "@/board/types";
import { arrangeClassSessions } from "./class-session-order";
import type { Db } from "./db";
import { DEFAULT_HOLD_NAME } from "./holds";
import { ApiError } from "./http/errors";
import { posterOf, type PosterCols } from "./poster";
import type { ClassSessionRef, ClassSessionState } from "./router-gateway";

/** 堂課 / 可借格 data access. A 堂課 belongs to one router 課堂 (ADR 0007). */

export type Session = {
  id: string;
  /** The 班級 of its 課堂 */
  classId: number;
  /** Its 課堂 (router Class Session id = the Key Check's `class_session_id`); at most one 堂課 per 課堂 */
  classSessionId: number;
  name: string;
  paused: boolean;
  /** 預約規則: 每人上限 (1–5) */
  perStudentLimit: number;
  /** 投影顯示設定: 遮蔽名稱 (投影監看頁 only; never the 分享連結 or the student API) */
  maskNames: boolean;
  /** 投影顯示設定: default of 「有人預約時自動跳到那一天」 */
  autoFollow: boolean;
};

export type SlotInput = { date: string; start: string; end: string; room: string };

/** One 可借格 of a 看板 — the same shape the browser renders. */
export type { BoardSlot };

export function makeSlotId(slot: SlotInput): string {
  return `${slot.date}_${slot.start}-${slot.end}_${slot.room}`;
}

type SessionRow = {
  id: string;
  class_id: number;
  class_session_id: number;
  name: string;
  paused: boolean;
  per_student_limit: number;
  mask_names: boolean;
  auto_follow: boolean;
};

/** The `sessions` columns `toSession` reads (prefix with an alias via `sessionCols("s")`). */
export const sessionCols = (alias = "") =>
  [
    "id",
    "class_id",
    "class_session_id",
    "name",
    "paused",
    "per_student_limit",
    "mask_names",
    "auto_follow",
  ]
    .map((c) => (alias ? `${alias}.${c}` : c))
    .join(", ");

export const toSession = (r: SessionRow): Session => ({
  id: r.id,
  classId: r.class_id,
  classSessionId: r.class_session_id,
  name: r.name,
  paused: r.paused,
  perStudentLimit: r.per_student_limit,
  maskNames: r.mask_names,
  autoFollow: r.auto_follow,
});

export type { SessionRow };

export const SESSION_EXISTS_NOTICE = "這個課堂已經有堂課";

/**
 * Creates the 堂課 of a 課堂. The caller checks that the 課堂 is 進行中 and belongs to
 * `classId`. Throws 409 CONFLICT when the 課堂 already has a 堂課.
 */
export async function createSession(
  db: Db,
  input: { classId: number; classSessionId: number; name: string },
): Promise<Session> {
  const [row] = await db.query<SessionRow>(
    `INSERT INTO sessions (class_id, class_session_id, name) VALUES ($1, $2, $3)
     ON CONFLICT (class_session_id) DO NOTHING
     RETURNING ${sessionCols()}`,
    [input.classId, input.classSessionId, input.name],
  );
  if (!row) throw new ApiError(409, "CONFLICT", SESSION_EXISTS_NOTICE);
  return toSession(row);
}

/**
 * The `sessions` columns 複製堂課 takes from the source: 預約規則 and 投影顯示設定.
 * 暫停 is not copied. Add a new rule or display column here.
 */
const COPIED_SETTING_COLUMNS = ["per_student_limit", "mask_names", "auto_follow"] as const;

export const NO_COPY_SOURCE_NOTICE = "這個班級在這個課堂之前沒有可複製的堂課";

/**
 * The 堂課 that 複製堂課 into `classSessionId` takes from (ADR 0008): of the 班級's 課堂
 * (`classSessions`, from teacher-classes) that start before it and have a 堂課, the latest.
 * 已結束 課堂 count. The order is `session_at`, not the 課堂 id: a back-filled 課堂 has a
 * larger id. `null` when there is none.
 */
export async function copySourceFor(
  db: Db,
  input: { classId: number; classSessionId: number; classSessions: readonly ClassSessionRef[] },
): Promise<Session | null> {
  const { ordered } = arrangeClassSessions(input.classSessions);
  return copySourceAmong(db, input.classId, input.classSessionId, ordered);
}

/** `copySourceFor` with the 課堂 already in start-time order (`arrangeClassSessions`). */
async function copySourceAmong(
  db: Db,
  classId: number,
  classSessionId: number,
  ordered: readonly ClassSessionRef[],
): Promise<Session | null> {
  const target = ordered.find((s) => s.id === classSessionId);
  if (!target) return null;
  const earlier = ordered
    .filter((s) => Date.parse(s.sessionAt) < Date.parse(target.sessionAt))
    .map((s) => s.id);
  if (earlier.length === 0) return null;
  const rows = await db.query<SessionRow>(
    `SELECT ${sessionCols()} FROM sessions
      WHERE class_id = $1 AND class_session_id = ANY($2::integer[])`,
    [classId, earlier],
  );
  const latest = earlier.findLast((id) => rows.some((r) => r.class_session_id === id));
  const row = rows.find((r) => r.class_session_id === latest);
  return row ? toSession(row) : null;
}

/**
 * 複製堂課 (ADR 0007): creates the 堂課 of a 課堂 from the 堂課 of the previous 課堂 of
 * the same 班級 (`copySourceFor`). It takes the 可借清單, 教師保留, 社長行事曆, 預約規則
 * and 投影顯示設定; never the 預約, 海報, 名冊 or 暫停. The two 堂課 share no rows.
 * All in one transaction. The caller checks that the 課堂 is 進行中 and belongs to `classId`.
 * Throws 400 INVALID_REQUEST when there is no source, 409 CONFLICT when the 課堂 already has a 堂課.
 */
export async function copySession(
  db: Db,
  input: {
    classId: number;
    classSessionId: number;
    classSessions: readonly ClassSessionRef[];
    name: string;
    now: Date;
  },
): Promise<Session> {
  return db.transaction(async (tx) => {
    const source = await copySourceFor(tx, input);
    if (!source) throw new ApiError(400, "INVALID_REQUEST", NO_COPY_SOURCE_NOTICE);
    const cols = COPIED_SETTING_COLUMNS.join(", ");
    const [row] = await tx.query<SessionRow>(
      `INSERT INTO sessions (class_id, class_session_id, name, ${cols})
       SELECT $1, $2, $3, ${cols} FROM sessions WHERE id = $4
       ON CONFLICT (class_session_id) DO NOTHING
       RETURNING ${sessionCols()}`,
      [input.classId, input.classSessionId, input.name, source.id],
    );
    if (!row) throw new ApiError(409, "CONFLICT", SESSION_EXISTS_NOTICE);
    await tx.query(
      `INSERT INTO slots (session_id, slot_id, date, start_time, end_time, room)
       SELECT $1, slot_id, date, start_time, end_time, room FROM slots WHERE session_id = $2`,
      [row.id, source.id],
    );
    await tx.query(
      `INSERT INTO slot_holds (session_id, slot_id, name, created_at)
       SELECT $1, slot_id, name, $3 FROM slot_holds WHERE session_id = $2`,
      [row.id, source.id, input.now],
    );
    // Keeps the source created_at (the 教師保留 copy uses `now`): the 社長行事曆 sorts ties by
    // created_at, so the copy lists the 社長有事 in the same order as the source.
    await tx.query(
      `INSERT INTO president_busy (session_id, date, start_time, end_time, name, created_at)
       SELECT $1, date, start_time, end_time, name, created_at FROM president_busy WHERE session_id = $2`,
      [row.id, source.id],
    );
    return toSession(row);
  });
}

/** 暫停／恢復 a 堂課's 預約 and 取消 (queries are unaffected). */
export async function setPaused(db: Db, sessionId: string, paused: boolean): Promise<void> {
  await db.query(`UPDATE sessions SET paused = $2 WHERE id = $1`, [sessionId, paused]);
}

/** Sets a 堂課's 預約規則 (每人上限 1–5). Validate first (`parseBookingRules`). */
export async function setBookingRules(
  db: Db,
  sessionId: string,
  rules: { perStudentLimit: number },
): Promise<void> {
  await db.query(`UPDATE sessions SET per_student_limit = $2 WHERE id = $1`, [sessionId, rules.perStudentLimit]);
}

export async function sessionById(db: Db, id: string): Promise<Session | null> {
  const [row] = await db.query<SessionRow>(
    `SELECT ${sessionCols()} FROM sessions WHERE id = $1`,
    [id],
  );
  return row ? toSession(row) : null;
}

/** The 堂課 of a 課堂, or `null` when the teacher has not made one yet. */
export async function sessionOfClassSession(db: Db, classSessionId: number): Promise<Session | null> {
  const [row] = await db.query<SessionRow>(
    `SELECT ${sessionCols()} FROM sessions WHERE class_session_id = $1`,
    [classSessionId],
  );
  return row ? toSession(row) : null;
}

export type SessionSummary = {
  id: string;
  classSessionId: number;
  name: string;
  slotCount: number;
};

/** The 堂課 of these 課堂 (those that have one), with their 可借格 count. */
export async function sessionsOfClassSessions(db: Db, classSessionIds: number[]): Promise<SessionSummary[]> {
  if (classSessionIds.length === 0) return [];
  const rows = await db.query<{ id: string; class_session_id: number; name: string; slot_count: number | string }>(
    `SELECT s.id, s.class_session_id, s.name,
            (SELECT count(*) FROM slots sl WHERE sl.session_id = s.id) AS slot_count
       FROM sessions s
      WHERE s.class_session_id = ANY($1::integer[])`,
    [classSessionIds],
  );
  return rows.map((r) => ({
    id: r.id,
    classSessionId: r.class_session_id,
    name: r.name,
    slotCount: Number(r.slot_count),
  }));
}

/** A 課堂 of a 班級 with its state and 堂課, and for a 課堂 without one, the 複製堂課 source. */
export type ClassSessionChoice = {
  id: number;
  name: string;
  sessionAt: string;
  status: ClassSessionState;
  session: SessionSummary | null;
  /** The 堂課 that 複製堂課 would copy; `null` when the 課堂 has a 堂課, is 已結束, or there is no source. */
  copySource: { id: string; name: string } | null;
};

/**
 * All 課堂 of a 班級 in start-time order (`arrangeClassSessions`, ADR 0008), each with its
 * 堂課 or its 複製堂課 source.
 */
export async function classSessionChoices(
  db: Db,
  cls: { id: number; classSessions: ClassSessionRef[] },
): Promise<ClassSessionChoice[]> {
  const { ordered } = arrangeClassSessions(cls.classSessions);
  const existingSessions = await sessionsOfClassSessions(db, ordered.map((s) => s.id));
  return Promise.all(
    ordered.map(async (cs) => {
      const session = existingSessions.find((s) => s.classSessionId === cs.id) ?? null;
      const source =
        session || cs.status === "ended"
          ? null
          : await copySourceAmong(db, cls.id, cs.id, ordered);
      return {
        id: cs.id,
        name: cs.name,
        sessionAt: cs.sessionAt,
        status: cs.status,
        session,
        copySource: source ? { id: source.id, name: source.name } : null,
      };
    }),
  );
}

/** Adds 可借格 to a 堂課, skipping ones it already has. */
export async function addSlots(db: Db, sessionId: string, slots: SlotInput[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const slot of slots) {
      await tx.query(
        `INSERT INTO slots (session_id, slot_id, date, start_time, end_time, room)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (session_id, slot_id) DO NOTHING`,
        [sessionId, makeSlotId(slot), slot.date, slot.start, slot.end, slot.room],
      );
    }
  });
}

/**
 * 看板: every 可借格 of a 堂課 with its booking state and the booker's 顯示名稱.
 * `club` is the 預約's 社團名稱 (none for an old 預約).
 * A 教師保留 is 已借 with the 保留 name as the booker and the club (ADR 0006); only with
 * `teacherView` is it marked `held: true`, so students and agents never see a third state.
 * `withPosters` adds each 預約's 海報 (teacher monitor and 分享連結; the student's listSlots never carries them).
 */
export async function boardOf(
  db: Db,
  sessionId: string,
  { teacherView = false, withPosters = false }: { teacherView?: boolean; withPosters?: boolean } = {},
): Promise<BoardSlot[]> {
  const rows = await db.query<
    PosterCols & {
      slot_id: string;
      date: string;
      start_time: string;
      end_time: string;
      room: string;
      display_name: string | null;
      club: string | null;
      booked: boolean;
      held: boolean;
      hold_name: string | null;
    }
  >(
    `SELECT s.slot_id, s.date, s.start_time, s.end_time, s.room,
            st.display_name, b.club, (b.id IS NOT NULL) AS booked,
            (h.slot_id IS NOT NULL) AS held, h.name AS hold_name,
            p.title AS poster_title, p.body AS poster_body
       FROM slots s
       LEFT JOIN bookings b ON b.session_id = s.session_id AND b.slot_id = s.slot_id
       LEFT JOIN students st ON st.student_id = b.student_id
       LEFT JOIN slot_holds h ON h.session_id = s.session_id AND h.slot_id = s.slot_id
       LEFT JOIN posters p ON p.booking_id = b.id
      WHERE s.session_id = $1
      ORDER BY s.date, s.start_time, s.room`,
    [sessionId],
  );
  return rows.map((r) => {
    const base = { slot_id: r.slot_id, date: r.date, start: r.start_time, end: r.end_time, room: r.room };
    if (r.booked) {
      const poster = withPosters ? posterOf(r) : null;
      return {
        ...base,
        status: "booked",
        booked_by: r.display_name ?? "",
        ...(r.club !== null ? { club: r.club } : {}),
        ...(poster ? { poster } : {}),
      };
    }
    if (r.held) {
      const name = r.hold_name ?? DEFAULT_HOLD_NAME;
      return {
        ...base,
        status: "booked",
        booked_by: name,
        club: name,
        ...(teacherView ? { held: true as const } : {}),
      };
    }
    return { ...base, status: "open" };
  });
}
