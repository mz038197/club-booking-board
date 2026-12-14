import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_KEYS, FAKE_TEACHERS } from "@/server/router-gateway/fake";
import { addSlots, createSession, type Session } from "@/server/sessions";
import { setupTestApp, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

/**
 * Agent Builder 第 2 堂的 PAR demo: 「2026/12/16 之後的週三，哪一天有教室可借，而且社長沒事？」
 * The agent combines listSlots with getPresidentCalendar; the answer is 12/30.
 */
let app: TestApp;
let session: Session;

const asTeacher = () => ({ cookies: teacherCookie(app, FAKE_TEACHERS.teacher) });
const WEDNESDAYS = ["2026-12-16", "2026-12-23", "2026-12-30"];

beforeEach(async () => {
  app = await setupTestApp();
  session = await createSession(app.db, { classId: 56, classSessionId: 789, name: "Agent Builder 第 2 堂" });
  await addSlots(
    app.db,
    session.id,
    WEDNESDAYS.map((date) => ({ date, start: "12:10", end: "13:00", room: "301" })),
  );

  const hold = await app.request(
    "PUT",
    `/api/teacher/sessions/${session.id}/slots/${encodeURIComponent("2026-12-16_12:10-13:00_301")}/hold`,
    { ...asTeacher(), body: { name: "熱舞社" } },
  );
  expect(hold.status).toBe(200);
  const busy = await app.request("POST", `/api/teacher/sessions/${session.id}/president-busy`, {
    ...asTeacher(),
    body: { date: "2026-12-23", name: "社長出國比賽" },
  });
  expect(busy.status).toBe(201);
});
afterEach(async () => {
  await app.close();
});

describe("PAR demo: listSlots + getPresidentCalendar", () => {
  it("shows that 12/30 is the only Wednesday after 12/16 that is open and that the 社長 is free", async () => {
    const slotsRes = await app.request("GET", "/api/v1/slots", { key: FAKE_KEYS.studentA });
    const calendarRes = await app.request("GET", "/api/v1/president-calendar?from=2026-12-17", {
      key: FAKE_KEYS.studentA,
    });
    expect(slotsRes.status).toBe(200);
    expect(calendarRes.status).toBe(200);
    const slots = (await slotsRes.json()).slots as { date: string; status: string; booked_by?: string }[];
    const busy = (await calendarRes.json()).busy as { date: string; all_day: boolean; name: string }[];

    expect(slots.map((s) => [s.date, s.status, s.booked_by])).toEqual([
      ["2026-12-16", "booked", "熱舞社"],
      ["2026-12-23", "open", undefined],
      ["2026-12-30", "open", undefined],
    ]);
    expect(busy.map((b) => [b.date, b.all_day, b.name])).toEqual([["2026-12-23", true, "社長出國比賽"]]);

    const busyDays = new Set(busy.filter((b) => b.all_day).map((b) => b.date));
    const answer = slots
      .filter((s) => s.date >= "2026-12-17" && s.status === "open" && !busyDays.has(s.date))
      .map((s) => s.date);
    expect(answer).toEqual(["2026-12-30"]);
  });
});
