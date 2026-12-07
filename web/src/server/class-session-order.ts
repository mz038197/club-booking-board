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
