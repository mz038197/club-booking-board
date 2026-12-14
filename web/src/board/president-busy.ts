/**
 * The 社長有事 rules (ADR 0009), shared by the 日展開 dialog and the server, the same as the
 * 教師保留 name rule (./hold-name.ts). Each rule returns why the input is refused, or null.
 */

/** One 社長有事 as students, agents and the teacher pages see it. */
export type PresidentBusy = {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** true when no 時段 is set: the 社長 is busy the whole day */
  all_day: boolean;
  /** HH:MM, null when all_day */
  start: string | null;
  /** HH:MM, null when all_day */
  end: string | null;
  name: string;
};

export const MAX_PRESIDENT_BUSY_NAME_LENGTH = 20;

/** How the 時段 of a 社長有事 reads in the UI and the 操作紀錄. */
export const ALL_DAY_LABEL = "整天";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Why a 社長有事 name is refused: required, at most 20 字 (Unicode code points after trimming). */
export function presidentBusyNameError(name: string): string | null {
  const length = [...name.trim()].length;
  if (length === 0) return "名稱必填";
  if (length > MAX_PRESIDENT_BUSY_NAME_LENGTH) return `名稱最多 ${MAX_PRESIDENT_BUSY_NAME_LENGTH} 字`;
  return null;
}

/**
 * Why a 時段 is refused. Empty start and end (null, undefined or "") mean 整天; otherwise
 * both are HH:MM and the end is later than the start.
 */
export function presidentBusyTimeError(start: string | null | undefined, end: string | null | undefined): string | null {
  const hasStart = start != null && start !== "";
  const hasEnd = end != null && end !== "";
  if (!hasStart && !hasEnd) return null;
  if (!hasStart || !hasEnd) return "時段的開始和結束要都填或都不填";
  if (!TIME.test(start) || !TIME.test(end)) return "時段必須是 HH:MM，例如 13:00";
  if (end <= start) return `時段 ${start}–${end} 的結束必須晚於開始`;
  return null;
}

/** 「13:00–15:00」 or 「整天」. */
export function presidentBusyTimeLabel(busy: Pick<PresidentBusy, "start" | "end">): string {
  return busy.start && busy.end ? `${busy.start}–${busy.end}` : ALL_DAY_LABEL;
}
