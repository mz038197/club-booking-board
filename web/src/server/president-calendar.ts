import {
  presidentBusyNameError,
  presidentBusyTimeError,
  presidentBusyTimeLabel,
  type PresidentBusy,
} from "@/board/president-busy";
import type { Db } from "./db";
import { ApiError } from "./http/errors";
import { isRealDate } from "./slot-list";
import { isUuid } from "./uuid";

export type { PresidentBusy };

/**
 * 社長行事曆 (ADR 0009): the 社長有事 a teacher sets in a 堂課. Simulated data, with no link
 * to 可借格 or 教室. Students and agents only read it (GET /api/v1/president-calendar).
 */

/** A valid new 社長有事; start and end are both null for 整天. */
export type PresidentBusyInput = { date: string; start: string | null; end: string | null; name: string };

const bad = (message: string) => new ApiError(400, "INVALID_REQUEST", message);

const optionalText = (value: unknown, what: string): string | null => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw bad(`${what}必須是文字`);
  return value;
};

/** Validates a 新增社長有事 body `{ date, start?, end?, name }`; 400 INVALID_REQUEST with the reason otherwise. */
export function parsePresidentBusy(body: Record<string, unknown>): PresidentBusyInput {
  const { date, name } = body;
  if (!isRealDate(date)) throw bad("日期必須是存在的 YYYY-MM-DD，例如 2026-12-23");
  const start = optionalText(body.start, "時段");
  const end = optionalText(body.end, "時段");
  const timeError = presidentBusyTimeError(start, end);
  if (timeError) throw bad(timeError);
  if (name !== undefined && typeof name !== "string") throw bad("名稱必須是文字");
  const nameError = presidentBusyNameError(name ?? "");
  if (nameError) throw bad(nameError);
  return { date, start, end, name: (name as string).trim() };
}

/** 「2026-12-24 13:00–15:00 社長看牙醫」, for the 操作紀錄. */
export function describePresidentBusy(busy: Pick<PresidentBusy, "date" | "start" | "end" | "name">): string {
  return `${busy.date} ${presidentBusyTimeLabel(busy)} ${busy.name}`;
}

type BusyRow = { id: string; date: string; start_time: string | null; end_time: string | null; name: string };

const COLUMNS = "id, date, start_time, end_time, name";

const toBusy = (r: BusyRow): PresidentBusy => ({
  id: r.id,
  date: r.date,
  all_day: r.start_time === null,
  start: r.start_time,
  end: r.end_time,
  name: r.name,
});

/** Adds one 社長有事 to a 堂課 and returns it. */
export async function addPresidentBusy(
  db: Db,
  input: PresidentBusyInput & { sessionId: string; now: Date },
): Promise<PresidentBusy> {
  const [row] = await db.query<BusyRow>(
    `INSERT INTO president_busy (session_id, date, start_time, end_time, name, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
    [input.sessionId, input.date, input.start, input.end, input.name, input.now],
  );
  return toBusy(row);
}

/** Deletes one 社長有事 of a 堂課 and returns what it was. Throws 404 NOT_FOUND when the 堂課 has no such one. */
export async function deletePresidentBusy(
  db: Db,
  input: { sessionId: string; busyId: string },
): Promise<PresidentBusy> {
  const rows = isUuid(input.busyId)
    ? await db.query<BusyRow>(
        `DELETE FROM president_busy WHERE session_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
        [input.sessionId, input.busyId],
      )
    : [];
  if (rows.length === 0) throw new ApiError(404, "NOT_FOUND", "這個堂課沒有這筆社長有事");
  return toBusy(rows[0]);
}

/** A date range of the 社長行事曆, both ends included; a missing end sets no limit on that side. */
export type DateRange = { from?: string; to?: string };

const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

const rangeEnd = (value: string | null, what: "from" | "to"): string | undefined => {
  if (value === null || value === "") return undefined;
  if (!DATE_FORMAT.test(value)) throw bad(`${what} 必須是 YYYY-MM-DD，例如 2026-12-17`);
  if (!isRealDate(value)) throw bad(`${what} 的日期 ${value} 不存在`);
  return value;
};

/** Reads the optional query `from` and `to` (YYYY-MM-DD); 400 INVALID_REQUEST with the reason otherwise. */
export function parseDateRange(query: URLSearchParams): DateRange {
  const from = rangeEnd(query.get("from"), "from");
  const to = rangeEnd(query.get("to"), "to");
  if (from && to && from > to) throw bad(`from（${from}）不能晚於 to（${to}）`);
  return { from, to };
}

/**
 * The 社長行事曆 of a 堂課, or only the days in `range` (both ends included):
 * sorted by date, then 整天 first, then start time (then the order they were added).
 */
export async function presidentCalendarOf(
  db: Db,
  sessionId: string,
  range: DateRange = {},
): Promise<PresidentBusy[]> {
  const rows = await db.query<BusyRow>(
    `SELECT ${COLUMNS} FROM president_busy
      WHERE session_id = $1
        AND ($2::text IS NULL OR date >= $2)
        AND ($3::text IS NULL OR date <= $3)
      ORDER BY date, start_time NULLS FIRST, end_time, created_at, id`,
    [sessionId, range.from ?? null, range.to ?? null],
  );
  return rows.map(toBusy);
}
