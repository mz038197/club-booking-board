import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FAKE_ENDED_CLASS_SESSION_ID,
  FAKE_KEYS,
  FAKE_NEXT_CLASS_SESSION_ID,
  FAKE_TEACHERS,
} from "@/server/router-gateway/fake";
import type { Teacher } from "@/server/router-gateway";
import { createSession, type Session } from "@/server/sessions";
import { setupTestApp, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

/**
 * 社長有事 (ADR 0009): the teacher adds and deletes them in a 堂課; students read the
 * 社長行事曆 through GET /api/v1/president-calendar.
 */
let app: TestApp;
let session: Session;

const { teacher, otherTeacher } = FAKE_TEACHERS;

beforeEach(async () => {
  app = await setupTestApp();
  session = await createSession(app.db, { classId: 56, classSessionId: 789, name: "12/16 第一堂" });
});
afterEach(async () => {
  await app.close();
});

const busyPath = (sessionId = session.id) => `/api/teacher/sessions/${sessionId}/president-busy`;

function addBusy(body: unknown, who: Teacher = teacher, sessionId = session.id) {
  return app.request("POST", busyPath(sessionId), { cookies: teacherCookie(app, who), body });
}

function deleteBusy(busyId: string, who: Teacher = teacher, sessionId = session.id) {
  return app.request("DELETE", `${busyPath(sessionId)}/${busyId}`, { cookies: teacherCookie(app, who) });
}

async function calendar(key: string = FAKE_KEYS.studentA) {
  const res = await app.request("GET", "/api/v1/president-calendar", { key });
  expect(res.status).toBe(200);
  return (await res.json()).busy as Record<string, unknown>[];
}

async function expectInvalid(res: Response, message: RegExp) {
  expect(res.status).toBe(400);
  const body = await res.json();
  expect(body.code).toBe("INVALID_REQUEST");
  expect(body.message).toMatch(message);
}

describe("POST /api/teacher/sessions/:id/president-busy — 新增社長有事", () => {
  it("adds a whole-day 社長有事 when no 時段 is given, and students read it", async () => {
    const res = await addBusy({ date: "2026-12-23", name: "社長出國比賽" });

    expect(res.status).toBe(201);
    const added = await res.json();
    expect(added).toEqual({
      id: expect.any(String),
      date: "2026-12-23",
      all_day: true,
      start: null,
      end: null,
      name: "社長出國比賽",
    });
    expect(await calendar()).toEqual([added]);
  });

  it("adds a 社長有事 with a 時段, and trims the name", async () => {
    const res = await addBusy({ date: "2026-12-24", start: "13:00", end: "15:00", name: "  社長看牙醫 " });

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      date: "2026-12-24",
      all_day: false,
      start: "13:00",
      end: "15:00",
      name: "社長看牙醫",
    });
  });

  it("takes a name of 20 字 (Unicode code points)", async () => {
    expect((await addBusy({ date: "2026-12-23", name: "忙".repeat(20) })).status).toBe(201);
    expect((await addBusy({ date: "2026-12-23", name: "😀".repeat(20) })).status).toBe(201);
  });

  it("takes several 社長有事 on one day, with overlapping 時段", async () => {
    await addBusy({ date: "2026-12-23", start: "10:00", end: "12:00", name: "開會" });
    const res = await addBusy({ date: "2026-12-23", start: "11:00", end: "13:00", name: "補考" });

    expect(res.status).toBe(201);
    expect(await calendar()).toHaveLength(2);
  });

  it.each([
    ["an empty name", { date: "2026-12-23", name: "   " }, /名稱/],
    ["a missing name", { date: "2026-12-23" }, /名稱/],
    ["a name of 21 字", { date: "2026-12-23", name: "忙".repeat(21) }, /20 字/],
    ["only a start", { date: "2026-12-23", start: "10:00", name: "開會" }, /開始和結束/],
    ["only an end", { date: "2026-12-23", end: "10:00", name: "開會" }, /開始和結束/],
    ["an end not later than the start", { date: "2026-12-23", start: "10:00", end: "10:00", name: "開會" }, /晚於/],
    ["a time that is not HH:MM", { date: "2026-12-23", start: "9:00", end: "10:00", name: "開會" }, /HH:MM/],
    ["a date that is not YYYY-MM-DD", { date: "2026/12/23", name: "開會" }, /YYYY-MM-DD/],
    ["a date that does not exist", { date: "2026-02-30", name: "開會" }, /YYYY-MM-DD/],
    ["a missing date", { name: "開會" }, /YYYY-MM-DD/],
  ])("refuses %s with 400 INVALID_REQUEST and adds nothing", async (_what, body, message) => {
    await expectInvalid(await addBusy(body), message);
    expect(await calendar()).toEqual([]);
  });

  it("refuses a body that is not a JSON object", async () => {
    await expectInvalid(await addBusy(["2026-12-23"]), /JSON/);
  });
});

describe("DELETE /api/teacher/sessions/:id/president-busy/:busyId — 刪除社長有事", () => {
  it("deletes the 社長有事, so students no longer read it", async () => {
    const keep = await (await addBusy({ date: "2026-12-23", name: "社長出國比賽" })).json();
    const gone = await (await addBusy({ date: "2026-12-24", name: "社長看牙醫" })).json();

    const res = await deleteBusy(gone.id);

    expect(res.status).toBe(204);
    expect(await calendar()).toEqual([keep]);
  });

  it("answers 404 NOT_FOUND for an unknown id, a deleted one, or one that is not a uuid", async () => {
    const added = await (await addBusy({ date: "2026-12-23", name: "社長出國比賽" })).json();
    await deleteBusy(added.id);

    for (const id of [added.id, "00000000-0000-4000-8000-000000000000", "nonsense"]) {
      const res = await deleteBusy(id);
      expect(res.status, id).toBe(404);
      expect((await res.json()).code).toBe("NOT_FOUND");
    }
  });

  it("answers 404 NOT_FOUND for a 社長有事 of another 堂課", async () => {
    const other = await createSession(app.db, { classId: 56, classSessionId: FAKE_NEXT_CLASS_SESSION_ID, name: "下週" });
    const added = await (await addBusy({ date: "2026-12-30", name: "社長出國比賽" }, teacher, other.id)).json();

    const res = await deleteBusy(added.id);

    expect(res.status).toBe(404);
  });
});

describe("社長有事 and the teacher 堂課 route", () => {
  it("refuses a teacher who does not own the 堂課's 班級", async () => {
    const added = await (await addBusy({ date: "2026-12-23", name: "社長出國比賽" })).json();

    expect((await addBusy({ date: "2026-12-24", name: "開會" }, otherTeacher)).status).toBe(403);
    expect((await deleteBusy(added.id, otherTeacher)).status).toBe(403);
    expect(await calendar()).toEqual([added]);
  });

  it("refuses a write from another origin with 403 FORBIDDEN", async () => {
    const res = await app.request("POST", busyPath(), {
      cookies: teacherCookie(app, teacher),
      body: { date: "2026-12-23", name: "開會" },
      origin: "https://evil.example.com",
    });

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("FORBIDDEN");
    expect(await calendar()).toEqual([]);
  });

  it("makes the 社長行事曆 of an 已結束 課堂 read-only with 403 CLASS_SESSION_ENDED", async () => {
    const ended = await createSession(app.db, { classId: 56, classSessionId: FAKE_ENDED_CLASS_SESSION_ID, name: "上週" });

    const add = await addBusy({ date: "2026-12-09", name: "開會" }, teacher, ended.id);
    const del = await deleteBusy("00000000-0000-4000-8000-000000000000", teacher, ended.id);

    expect(add.status).toBe(403);
    expect((await add.json()).code).toBe("CLASS_SESSION_ENDED");
    expect(del.status).toBe(403);
    expect((await del.json()).code).toBe("CLASS_SESSION_ENDED");
  });

  it("lets the teacher prepare the 社長行事曆 of a 未開始 課堂", async () => {
    const upcoming = await createSession(app.db, { classId: 56, classSessionId: FAKE_NEXT_CLASS_SESSION_ID, name: "下週" });

    const add = await addBusy({ date: "2026-12-30", name: "社長出國比賽" }, teacher, upcoming.id);
    expect(add.status).toBe(201);
    expect(await calendar(FAKE_KEYS.studentANextClassSession)).toEqual([await add.json()]);
  });
});

describe("教師操作紀錄", () => {
  it("records each add and delete with the date, the 時段 and the name", async () => {
    const whole = await (await addBusy({ date: "2026-12-23", name: "社長出國比賽" })).json();
    await addBusy({ date: "2026-12-24", start: "13:00", end: "15:00", name: "社長看牙醫" });
    await deleteBusy(whole.id);

    const res = await app.request("GET", `/api/teacher/sessions/${session.id}/admin-log`, {
      cookies: teacherCookie(app, teacher),
    });
    const entries = (await res.json()).entries as { action: string; message: string }[];

    expect(entries.map((e) => e.action)).toEqual(["deletePresidentBusy", "addPresidentBusy", "addPresidentBusy"]);
    const [deleted, timed, wholeDay] = entries.map((e) => e.message);
    for (const part of ["2026-12-23", "整天", "社長出國比賽"]) {
      expect(wholeDay).toContain(part);
      expect(deleted).toContain(part);
    }
    for (const part of ["2026-12-24", "13:00", "15:00", "社長看牙醫"]) expect(timed).toContain(part);
  });

  it("records nothing for a refused add", async () => {
    await addBusy({ date: "2026-12-23", name: "" });

    const res = await app.request("GET", `/api/teacher/sessions/${session.id}/admin-log`, {
      cookies: teacherCookie(app, teacher),
    });
    expect((await res.json()).entries).toEqual([]);
  });
});
