import type { ClassSessionRef } from "./router-gateway";

/**
 * The 課堂 of a 班級 for the 教師頁面 (ADR 0008): ordered by start time, and the one
 * selected by default — the 進行中 課堂; else the nearest 未開始 one; else the last
 * 已結束 one; `null` when the 班級 has no 課堂. Pure: no clock, no I/O.
 */
export function arrangeClassSessions<T extends Pick<ClassSessionRef, "id" | "sessionAt" | "status">>(
  classSessions: readonly T[],
): { ordered: T[]; selectedId: number | null } {
  const ordered = [...classSessions].sort((a, b) => Date.parse(a.sessionAt) - Date.parse(b.sessionAt));
  const selected =
    ordered.find((s) => s.status === "in_progress") ??
    ordered.find((s) => s.status === "upcoming") ??
    ordered.findLast((s) => s.status === "ended") ??
    null;
  return { ordered, selectedId: selected?.id ?? null };
}

/**
 * Which 課堂 the 班級頁 shows, from `?class_session=` (`wantedId`; `null` when absent, `NaN`
 * when not an id). Without one, `pin` the default (`arrangeClassSessions`) in the URL, so
 * the page's refresh keeps showing that 課堂 after it ends instead of moving to the next one;
 * a 班級 with no 課堂 shows nothing. A listed 課堂 is `show`n; one not listed is `unlisted`.
 */
export function classPageSelection(
  classSessions: readonly Pick<ClassSessionRef, "id" | "sessionAt" | "status">[],
  wantedId: number | null,
): { pin: number } | { show: number | null } | { unlisted: true } {
  if (wantedId === null) {
    const { selectedId } = arrangeClassSessions(classSessions);
    return selectedId === null ? { show: null } : { pin: selectedId };
  }
  return classSessions.some((s) => s.id === wantedId) ? { show: wantedId } : { unlisted: true };
}
