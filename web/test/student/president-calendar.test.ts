import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_KEYS, FAKE_NOTICES, FAKE_TEACHERS } from "@/server/router-gateway/fake";
import { addSlots, createSession, type Session } from "@/server/sessions";
import { setupTestApp, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

/** GET /api/v1/president-calendar (getPresidentCalendar): the 社長行事曆 of the caller's 課堂's 堂課. */
let app: TestApp;
let session: Session;

const asTeacher = () => ({ cookies: teacherCookie(app, FAKE_TEACHERS.teacher) });

beforeEach(async () => {
  app = await setupTestApp();
  session = await createSession(app.db, { classId: 56, classSessionId: 789, name: "12/16 第一堂" });
});
afterEach(async () => {
  await app.close();
});

async function addBusy(body: Record<string, unknown>, sessionId = session.id) {
  const res = await app.request("POST", `/api/teacher/sessions/${sessionId}/president-busy`, { ...asTeacher(), body });
  expect(res.status).toBe(201);
  return res.json();
}

const getCalendar = (key: string = FAKE_KEYS.studentA) => app.request("GET", "/api/v1/president-calendar", { key });

describe("GET /api/v1/president-calendar — 社長行事曆", () => {
  it("gives the whole 社長行事曆 of the 課堂's 堂課, by date, 整天 first, then start time", async () => {
    await addBusy({ date: "2026-12-24", start: "13:00", end: "15:00", name: "社長看牙醫" });
    await addBusy({ date: "2026-12-24", start: "09:00", end: "10:00", name: "社長開會" });
    await addBusy({ date: "2026-12-24", name: "社長發燒" });
    await addBusy({ date: "2026-12-23", name: "社長出國比賽" });

    const res = await getCalendar();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.session).toEqual({ id: session.id, name: "12/16 第一堂" });
    expect(body.busy).toEqual([
      { id: expect.any(String), date: "2026-12-23", all_day: true, start: null, end: null, name: "社長出國比賽" },
      { id: expect.any(String), date: "2026-12-24", all_day: true, start: null, end: null, name: "社長發燒" },
      { id: expect.any(String), date: "2026-12-24", all_day: false, start: "09:00", end: "10:00", name: "社長開會" },
      { id: expect.any(String), date: "2026-12-24", all_day: false, start: "13:00", end: "15:00", name: "社長看牙醫" },
    ]);
  });

  it("gives every classmate the same list, and an empty list when the teacher set nothing", async () => {
    expect((await (await getCalendar()).json()).busy).toEqual([]);
    await addBusy({ date: "2026-12-23", name: "社長出國比賽" });

    const a = await (await getCalendar(FAKE_KEYS.studentA)).json();
    const b = await (await getCalendar(FAKE_KEYS.studentB)).json();

    expect(a.busy).toHaveLength(1);
    expect(b).toEqual(a);
  });

  it("does not depend on the 可借清單: a day with no 可借格 can have a 社長有事", async () => {
    await addSlots(app.db, session.id, [{ date: "2026-12-16", start: "12:10", end: "13:00", room: "301" }]);
    await addBusy({ date: "2026-12-25", name: "社長出國比賽" });

    expect((await (await getCalendar()).json()).busy.map((b: { date: string }) => b.date)).toEqual(["2026-12-25"]);
  });

  it("gives only the 社長行事曆 of the caller's 課堂's 堂課", async () => {
    await addBusy({ date: "2026-12-23", name: "本週的事" });
    const next = await createSession(app.db, { classId: 56, classSessionId: 791, name: "下週" });
    await addBusy({ date: "2026-12-30", name: "下週的事" }, next.id);
    const other = await createSession(app.db, { classId: 57, classSessionId: 790, name: "57 班" });
    const byOtherTeacher = await app.request("POST", `/api/teacher/sessions/${other.id}/president-busy`, {
      cookies: teacherCookie(app, FAKE_TEACHERS.otherTeacher),
      body: { date: "2026-12-23", name: "別班的事" },
    });
    expect(byOtherTeacher.status).toBe(201);

    const names = async (key: string) =>
      ((await (await getCalendar(key)).json()).busy as { name: string }[]).map((b) => b.name);

    expect(await names(FAKE_KEYS.studentA)).toEqual(["本週的事"]);
    expect(await names(FAKE_KEYS.studentANextClassSession)).toEqual(["下週的事"]);
    expect(await names(FAKE_KEYS.otherClass)).toEqual(["別班的事"]);
  });

  it("works while the 堂課 is 暫停", async () => {
    await addBusy({ date: "2026-12-23", name: "社長出國比賽" });
    const paused = await app.request("PUT", `/api/teacher/sessions/${session.id}/pause`, {
      ...asTeacher(),
      body: { paused: true },
    });
    expect(paused.status).toBe(200);

    const res = await getCalendar();

    expect(res.status).toBe(200);
    expect((await res.json()).busy).toHaveLength(1);
  });

  it("is written in the API 呼叫紀錄 as getPresidentCalendar", async () => {
    await getCalendar();

    const res = await app.request("GET", `/api/teacher/sessions/${session.id}/api-calls`, asTeacher());
    const calls = (await res.json()).calls as Record<string, unknown>[];

    expect(calls).toEqual([
      expect.objectContaining({ action: "getPresidentCalendar", display_name: "07王小明", status: 200, code: null }),
    ]);
  });

  describe("from and to (both optional, both included)", () => {
    const datesOf = async (query: string) => {
      const res = await app.request("GET", `/api/v1/president-calendar${query}`, { key: FAKE_KEYS.studentA });
      expect(res.status).toBe(200);
      return ((await res.json()).busy as { date: string }[]).map((b) => b.date);
    };

    beforeEach(async () => {
      for (const date of ["2026-12-16", "2026-12-17", "2026-12-23", "2026-12-30", "2027-01-06"]) {
        await addBusy({ date, name: `事 ${date}` });
      }
    });

    it("gives only the days from from to to, both included", async () => {
      expect(await datesOf("?from=2026-12-17&to=2026-12-30")).toEqual(["2026-12-17", "2026-12-23", "2026-12-30"]);
    });

    it("takes only from, or only to", async () => {
      expect(await datesOf("?from=2026-12-23")).toEqual(["2026-12-23", "2026-12-30", "2027-01-06"]);
      expect(await datesOf("?to=2026-12-17")).toEqual(["2026-12-16", "2026-12-17"]);
    });

    it("takes the same day as from and to", async () => {
      expect(await datesOf("?from=2026-12-23&to=2026-12-23")).toEqual(["2026-12-23"]);
    });

    it("has no range limit", async () => {
      expect(await datesOf("?from=2000-01-01&to=2099-12-31")).toHaveLength(5);
    });

    it("treats an empty from or to as not given", async () => {
      expect(await datesOf("?from=&to=")).toHaveLength(5);
    });

    it.each([
      ["from is not YYYY-MM-DD", "?from=2026/12/17", "from 必須是 YYYY-MM-DD，例如 2026-12-17"],
      ["to is not YYYY-MM-DD", "?to=2026-12-7", "to 必須是 YYYY-MM-DD，例如 2026-12-17"],
      ["from does not exist", "?from=2026-02-30", "from 的日期 2026-02-30 不存在"],
      ["to does not exist", "?to=2026-13-01", "to 的日期 2026-13-01 不存在"],
      ["from is later than to", "?from=2026-12-30&to=2026-12-23", "from（2026-12-30）不能晚於 to（2026-12-23）"],
    ])("refuses with 400 INVALID_REQUEST when %s", async (_what, query, message) => {
      const res = await app.request("GET", `/api/v1/president-calendar${query}`, { key: FAKE_KEYS.studentA });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ code: "INVALID_REQUEST", message });
    });

    it("writes a refused range in the API 呼叫紀錄 with 400 INVALID_REQUEST", async () => {
      await app.request("GET", "/api/v1/president-calendar?from=2026-02-30", { key: FAKE_KEYS.studentA });

      const res = await app.request("GET", `/api/teacher/sessions/${session.id}/api-calls`, asTeacher());
      expect((await res.json()).calls).toEqual([
        expect.objectContaining({ action: "getPresidentCalendar", status: 400, code: "INVALID_REQUEST" }),
      ]);
    });
  });

  describe("errors, the same as listSlots", () => {
    it("refuses with 403 BOOKING_CLOSED 「老師還沒開放預約」 when the 課堂 has no 堂課", async () => {
      const res = await getCalendar(FAKE_KEYS.otherClass);

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code: "BOOKING_CLOSED", message: "老師還沒開放預約" });
    });

    it.each([
      ["no", undefined, 401, "UNAUTHORIZED"],
      ["an invalid", "vcr_sk_unknown_key", 401, "UNAUTHORIZED"],
      ["an expired", FAKE_KEYS.expired, 401, "UNAUTHORIZED"],
      ["a Personal API", FAKE_KEYS.personal, 403, "NOT_A_STUDENT"],
      ["an unavailable", FAKE_KEYS.unavailable, 503, "ROUTER_UNAVAILABLE"],
    ])("answers %s key the same as listSlots", async (_what, key, status, code) => {
      const res = await app.request("GET", "/api/v1/president-calendar", { key });
      const slots = await app.request("GET", "/api/v1/slots", { key });

      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(code);
      expect(body).toEqual(await slots.json());
    });

    it("carries the router's message for an expired key", async () => {
      const res = await getCalendar(FAKE_KEYS.expired);

      expect(await res.json()).toEqual({ code: "UNAUTHORIZED", message: FAKE_NOTICES.expired });
    });
  });

  it("has no write method for students", async () => {
    const mod = (await import("@/app/api/v1/president-calendar/route")) as Record<string, unknown>;

    expect(Object.keys(mod).filter((k) => ["POST", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([]);
  });
});

describe("學生分享連結", () => {
  it("does not show the 社長行事曆", async () => {
    await addSlots(app.db, session.id, [{ date: "2026-12-23", start: "12:10", end: "13:00", room: "301" }]);
    await addBusy({ date: "2026-12-23", name: "社長出國比賽" });
    const made = await app.request("POST", `/api/teacher/sessions/${session.id}/share-link`, asTeacher());
    expect(made.status).toBe(201);

    const res = await app.request("GET", `/api/share/${(await made.json()).share_link.token}`);

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("301");
    expect(text).not.toContain("社長出國比賽");
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["session", "slots"]);
  });
});
