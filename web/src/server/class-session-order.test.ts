import { describe, expect, it } from "vitest";
import type { ClassSessionRef } from "./router-gateway";
import { arrangeClassSessions, classPageSelection } from "./class-session-order";

const cs = (id: number, sessionAt: string, status: ClassSessionRef["status"]): ClassSessionRef => ({
  id,
  name: `第 ${id} 堂`,
  sessionAt,
  status,
});

const ids = (list: { id: number }[]) => list.map((s) => s.id);

describe("arrangeClassSessions — 課堂 order and default selection (ADR 0008)", () => {
  it("orders the 課堂 by start time, not by id or by the given order", () => {
    const { ordered } = arrangeClassSessions([
      cs(3, "2026-12-14T01:00:00+00:00", "upcoming"),
      cs(1, "2026-11-30T01:00:00+00:00", "ended"),
      cs(9, "2026-12-07T01:00:00+00:00", "in_progress"),
    ]);
    expect(ids(ordered)).toEqual([1, 9, 3]);
  });

  it("compares instants, not text, across time zones", () => {
    const { ordered } = arrangeClassSessions([
      cs(1, "2026-12-07T09:00:00+08:00", "ended"), // 01:00Z
      cs(2, "2026-12-07T00:30:00+00:00", "ended"),
    ]);
    expect(ids(ordered)).toEqual([2, 1]);
  });

  it("selects the 進行中 課堂 when there is one", () => {
    const { selectedId } = arrangeClassSessions([
      cs(1, "2026-11-30T01:00:00Z", "ended"),
      cs(2, "2026-12-07T01:00:00Z", "in_progress"),
      cs(3, "2026-12-14T01:00:00Z", "upcoming"),
    ]);
    expect(selectedId).toBe(2);
  });

  it("else selects the nearest 未開始 課堂", () => {
    const { selectedId } = arrangeClassSessions([
      cs(4, "2026-12-21T01:00:00Z", "upcoming"),
      cs(1, "2026-11-30T01:00:00Z", "ended"),
      cs(3, "2026-12-14T01:00:00Z", "upcoming"),
    ]);
    expect(selectedId).toBe(3);
  });

  it("else selects the last 已結束 課堂", () => {
    const { selectedId } = arrangeClassSessions([
      cs(2, "2026-12-07T01:00:00Z", "ended"),
      cs(1, "2026-11-30T01:00:00Z", "ended"),
    ]);
    expect(selectedId).toBe(2);
  });

  it("selects nothing for a 班級 with no 課堂", () => {
    expect(arrangeClassSessions([])).toEqual({ ordered: [], selectedId: null });
  });

  it("does not change the list it is given", () => {
    const given = [cs(2, "2026-12-07T01:00:00Z", "ended"), cs(1, "2026-11-30T01:00:00Z", "ended")];
    arrangeClassSessions(given);
    expect(ids(given)).toEqual([2, 1]);
  });
});

describe("classPageSelection — which 課堂 the 班級頁 shows (ADR 0008)", () => {
  it("pins the default 課堂 in the URL when the page has no ?class_session", () => {
    const listed = [cs(2, "2026-12-07T01:00:00Z", "in_progress"), cs(3, "2026-12-14T01:00:00Z", "upcoming")];
    expect(classPageSelection(listed, null)).toEqual({ pin: 2 });
  });

  it("keeps showing the pinned 課堂 after it ends, not the next 未開始 one", () => {
    const later = [cs(2, "2026-12-07T01:00:00Z", "ended"), cs(3, "2026-12-14T01:00:00Z", "upcoming")];
    expect(classPageSelection(later, 2)).toEqual({ show: 2 });
  });

  it("shows nothing and pins nothing for a 班級 with no 課堂", () => {
    expect(classPageSelection([], null)).toEqual({ show: null });
  });

  it("says a 課堂 that is not listed is unlisted", () => {
    expect(classPageSelection([cs(3, "2026-12-14T01:00:00Z", "upcoming")], 2)).toEqual({ unlisted: true });
    expect(classPageSelection([cs(3, "2026-12-14T01:00:00Z", "upcoming")], Number.NaN)).toEqual({ unlisted: true });
  });
});
