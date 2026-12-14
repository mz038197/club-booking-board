import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FAKE_CLASSES,
  FAKE_CLASS_SESSION_ID,
  FAKE_ENDED_CLASS_SESSION_ID,
  FAKE_KEYS,
  FAKE_NEXT_CLASS_SESSION_ID,
  FAKE_TEACHERS,
  createFakeGateway,
} from "@/server/router-gateway/fake";
import type { RouterGateway } from "@/server/router-gateway";
import type { Db } from "@/server/db";
import { addSlots, copySession, createSession } from "@/server/sessions";
import { setupTestApp, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

/**
 * 複製堂課 (ADR 0007, 0008): 班級 56 has 789 「第 5 堂」 (進行中, FAKE_KEYS.studentA) and the
 * next 課堂 791 「第 6 堂」 (未開始, FAKE_KEYS.studentANextClassSession). A teacher prepares 791 early.
 */
let app: TestApp;

const { teacher } = FAKE_TEACHERS;
const asTeacher = () => ({ cookies: teacherCookie(app, teacher) });
const NEXT = FAKE_NEXT_CLASS_SESSION_ID;

const A101 = "2026-12-16_12:10-13:00_A101";
const A102 = "2026-12-16_12:10-13:00_A102";
const A103 = "2026-12-16_12:10-13:00_A103";
const POSTER = { title: "吉他社迎新", body: "歡迎大家來吉他社玩，自備撥片，現場有老師帶大家彈第一首歌！" };

beforeEach(async () => {
  app = await setupTestApp();
});
afterEach(async () => {
  await app.close();
});

async function post(path: string, body: unknown, method = "POST") {
  return app.request(method, path, { ...asTeacher(), body });
}

async function makeSession(classSessionId: number, extra: Record<string, unknown> = {}) {
  const res = await post("/api/teacher/classes/56/sessions", { class_session_id: classSessionId, ...extra });
  return res;
}

/** The earlier 課堂's 堂課: 3 可借格, A102 保留「社團幹部」, rules 2, 遮蔽名稱 on; studentA books A101 with a 海報. */
async function makeSource(): Promise<string> {
  const res = await makeSession(789, { name: "第 5 堂的堂課" });
  expect(res.status).toBe(201);
  const id = (await res.json()).session.id as string;
  const slots = await app.request("PUT", `/api/teacher/sessions/${id}/slots`, { ...asTeacher(), body: {
    slots: [
      { date: "2026-12-16", start: "12:10", end: "13:00", room: "A101" },
      { date: "2026-12-16", start: "12:10", end: "13:00", room: "A102" },
      { date: "2026-12-16", start: "12:10", end: "13:00", room: "A103" },
    ],
  } });
  expect(slots.status).toBeLessThan(300);
  expect((await post(`/api/teacher/sessions/${id}/slots/${encodeURIComponent(A102)}/hold`, { name: "社團幹部" }, "PUT")).status).toBe(200);
  expect((await post(`/api/teacher/sessions/${id}/rules`, { per_student_limit: 2 }, "PUT")).status).toBe(200);
  expect((await post(`/api/teacher/sessions/${id}/display-settings`, { mask_names: true }, "PATCH")).status).toBe(200);
  const booked = await app.request("POST", "/api/v1/bookings", { key: FAKE_KEYS.studentA, body: { slot_id: A101 } });
  expect(booked.status).toBe(201);
  const bookingId = (await booked.json()).booking_id as string;
  const pinned = await app.request("POST", `/api/v1/bookings/${bookingId}/poster`, { key: FAKE_KEYS.studentA, body: POSTER });
  expect(pinned.status).toBe(200);
  return id;
}

async function copyInto(classSessionId: number, extra: Record<string, unknown> = {}) {
  return makeSession(classSessionId, { copy_previous: true, ...extra });
}

async function sessionDetail(id: string) {
  const res = await app.request("GET", `/api/teacher/sessions/${id}`, asTeacher());
  expect(res.status).toBe(200);
  return res.json();
}

describe("POST /api/teacher/classes/:classId/sessions with copy_previous — 複製堂課", () => {
  it("copies the 可借清單, 保留, rules and 顯示設定 of the previous 課堂's 堂課", async () => {
    await makeSource();

    const res = await copyInto(NEXT, { name: "第 6 堂的堂課" });

    expect(res.status).toBe(201);
    const made = (await res.json()).session;
    expect(made).toMatchObject({ class_session_id: NEXT, name: "第 6 堂的堂課" });
    const detail = await sessionDetail(made.id);
    expect(detail.session.per_student_limit).toBe(2);
    expect(detail.slots).toEqual([
      { slot_id: A101, date: "2026-12-16", start: "12:10", end: "13:00", room: "A101", status: "open" },
      { slot_id: A102, date: "2026-12-16", start: "12:10", end: "13:00", room: "A102", status: "booked", booked_by: "社團幹部" },
      { slot_id: A103, date: "2026-12-16", start: "12:10", end: "13:00", room: "A103", status: "open" },
    ]);
    const display = await app.request("GET", `/api/teacher/sessions/${made.id}/monitor`, asTeacher());
    expect(display.status).toBe(200);
    expect((await display.json()).settings).toEqual({ mask_names: true, auto_follow: false });
  });
});

describe("複製堂課 leaves the source's 預約 behind and keeps the two 堂課 apart", () => {
  it("brings no 預約, 海報, 名冊 or 暫停", async () => {
    const source = await makeSource();
    expect((await post(`/api/teacher/sessions/${source}/pause`, { paused: true }, "PUT")).status).toBe(200);

    const made = (await (await copyInto(NEXT)).json()).session;

    const bookings = await app.request("GET", `/api/teacher/sessions/${made.id}/bookings`, asTeacher());
    expect(await bookings.json()).toEqual({ bookings: [] });
    const roster = await app.request("GET", `/api/teacher/sessions/${made.id}/roster`, asTeacher());
    expect(await roster.json()).toEqual({ students: [] });
    expect((await sessionDetail(made.id)).session.paused).toBe(false);
    const monitor = await app.request("GET", `/api/teacher/sessions/${made.id}/monitor`, asTeacher());
    const slots = (await monitor.json()).slots as Record<string, unknown>[];
    expect(slots.some((s) => "poster" in s)).toBe(false);
    // The student of the later 課堂 sees A101 open: the source's 預約 stayed there.
    const studentView = await app.request("GET", "/api/v1/slots", { key: FAKE_KEYS.studentANextClassSession });
    expect(studentView.status).toBe(200);
    const a101 = ((await studentView.json()).slots as { slot_id: string; status: string }[]).find((s) => s.slot_id === A101);
    expect(a101?.status).toBe("open");
  });

  it("changes to the copy's 可借清單 or 保留 do not reach the source, and the other way round", async () => {
    const source = await makeSource();
    const made = (await (await copyInto(NEXT)).json()).session;

    const holdOf = (id: string, slot: string) =>
      `/api/teacher/sessions/${id}/slots/${encodeURIComponent(slot)}/hold`;
    expect((await app.request("DELETE", holdOf(made.id, A102), asTeacher())).status).toBe(204);
    expect((await app.request("DELETE", `/api/teacher/sessions/${made.id}/slots/${encodeURIComponent(A103)}`, asTeacher())).status).toBeLessThan(300);
    expect((await post(holdOf(source, A103), { name: "熱舞社" }, "PUT")).status).toBe(200);

    const sourceSlots = (await sessionDetail(source)).slots as Record<string, unknown>[];
    expect(sourceSlots.map((s) => [s.slot_id, s.status, s.booked_by])).toEqual([
      [A101, "booked", "07王小明"],
      [A102, "booked", "社團幹部"],
      [A103, "booked", "熱舞社"],
    ]);
    const copySlots = (await sessionDetail(made.id)).slots as Record<string, unknown>[];
    expect(copySlots.map((s) => [s.slot_id, s.status])).toEqual([
      [A101, "open"],
      [A102, "open"],
    ]);
  });
});

describe("複製堂課 copies the 社長行事曆 (ADR 0009)", () => {
  const busyPath = (id: string) => `/api/teacher/sessions/${id}/president-busy`;
  const calendarOf = async (key: string) => {
    const res = await app.request("GET", "/api/v1/president-calendar", { key });
    expect(res.status).toBe(200);
    return (await res.json()).busy as { id: string; date: string; start: string | null; end: string | null; name: string }[];
  };

  async function sourceWithBusy(): Promise<string> {
    const source = await makeSource();
    expect((await post(busyPath(source), { date: "2026-12-23", name: "社長出國比賽" })).status).toBe(201);
    expect((await post(busyPath(source), { date: "2026-12-24", start: "13:00", end: "15:00", name: "社長看牙醫" })).status).toBe(201);
    return source;
  }

  it("gives the new 堂課 every 社長有事 of the source, with new ids", async () => {
    await sourceWithBusy();

    const res = await copyInto(NEXT);

    expect(res.status).toBe(201);
    const sourceCalendar = await calendarOf(FAKE_KEYS.studentA);
    const copyCalendar = await calendarOf(FAKE_KEYS.studentANextClassSession);
    expect(copyCalendar).toEqual([
      { id: expect.any(String), date: "2026-12-23", all_day: true, start: null, end: null, name: "社長出國比賽" },
      { id: expect.any(String), date: "2026-12-24", all_day: false, start: "13:00", end: "15:00", name: "社長看牙醫" },
    ]);
    const sourceIds = new Set(sourceCalendar.map((b) => b.id));
    expect(copyCalendar.some((b) => sourceIds.has(b.id))).toBe(false);
  });

  it("adding or deleting a 社長有事 in one 堂課 does not change the other", async () => {
    const source = await sourceWithBusy();
    const made = (await (await copyInto(NEXT)).json()).session;
    const [copiedTrip] = await calendarOf(FAKE_KEYS.studentANextClassSession);

    expect((await app.request("DELETE", `${busyPath(made.id)}/${copiedTrip.id}`, asTeacher())).status).toBeLessThan(300);
    expect((await post(busyPath(source), { date: "2026-12-25", name: "社長聖誕晚會" })).status).toBe(201);

    expect((await calendarOf(FAKE_KEYS.studentA)).map((b) => b.name)).toEqual(["社長出國比賽", "社長看牙醫", "社長聖誕晚會"]);
    expect((await calendarOf(FAKE_KEYS.studentANextClassSession)).map((b) => b.name)).toEqual(["社長看牙醫"]);
  });
});

describe("which 堂課 複製堂課 copies", () => {
  it("takes the latest earlier 課堂 of the same 班級 that has a 堂課", async () => {
    await createSession(app.db, { classId: 56, classSessionId: 700, name: "更早的堂課" });
    await createSession(app.db, { classId: 57, classSessionId: 790, name: "別班的堂課" });
    await createSession(app.db, { classId: 56, classSessionId: 795, name: "之後的堂課" });
    await makeSource();

    const list = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());
    const next = ((await list.json()).class_sessions as { id: number; copy_source: unknown }[]).find((s) => s.id === NEXT);
    expect(next?.copy_source).toEqual({ id: expect.any(String), name: "第 5 堂的堂課" });

    const made = (await (await copyInto(NEXT)).json()).session;
    expect((await sessionDetail(made.id)).slots).toHaveLength(3);
  });

  it("offers no source when no earlier 課堂 has a 堂課, and refuses the copy with 400 without making a 堂課", async () => {
    await createSession(app.db, { classId: 57, classSessionId: 700, name: "別班的堂課" });

    const list = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());
    expect(((await list.json()).class_sessions as { copy_source: unknown }[]).map((s) => s.copy_source)).toEqual([
      null,
      null,
      null,
    ]);

    const res = await copyInto(789);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: "INVALID_REQUEST", message: "這個班級在這個課堂之前沒有可複製的堂課" });
    expect((await app.request("GET", "/api/v1/slots", { key: FAKE_KEYS.studentA })).status).toBe(403);
  });

  it("answers 409 CONFLICT when the 課堂 already has a 堂課, and keeps that 堂課 as it is", async () => {
    await makeSource();
    const first = (await (await makeSession(NEXT, { name: "自己建的" })).json()).session;

    const res = await copyInto(NEXT);

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("CONFLICT");
    const detail = await sessionDetail(first.id);
    expect(detail.session.name).toBe("自己建的");
    expect(detail.slots).toEqual([]);
  });

  it("answers 400 INVALID_REQUEST when copy_previous is not a boolean", async () => {
    await makeSource();
    const res = await copyInto(NEXT, { copy_previous: "yes" });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_REQUEST");
  });
});

describe("「the previous 課堂」 goes by start time, not by 課堂 id (ADR 0008)", () => {
  /** 班級 56 plus 「補課」 (id 800): made after 791 but starts before it, on 12-20. */
  const BACKFILLED = 800;
  function gatewayWithBackfilled(): RouterGateway {
    const fake = createFakeGateway({});
    return {
      ...fake,
      async teacherClasses(userId, sid) {
        const answer = await fake.teacherClasses(userId, sid);
        if (!answer.ok) return answer;
        return {
          ...answer,
          classes: answer.classes.map((c) =>
            c.id === FAKE_CLASSES.monday.id
              ? {
                  ...c,
                  classSessions: [
                    ...c.classSessions,
                    { id: BACKFILLED, name: "補課", sessionAt: "2026-12-20T02:00:00+00:00", status: "upcoming" as const },
                  ],
                }
              : c,
          ),
        };
      },
    };
  }

  async function copySourceOf(classSessionId: number) {
    const list = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());
    const rows = (await list.json()).class_sessions as { id: number; copy_source: { name: string } | null }[];
    return rows.find((s) => s.id === classSessionId)?.copy_source ?? null;
  }

  it("copies a back-filled 課堂's 堂課 into the 課堂 made before it but starting after it", async () => {
    await app.close();
    app = await setupTestApp({ gateway: gatewayWithBackfilled() });
    await makeSource();
    const backfilled = await makeSession(BACKFILLED, { name: "補課的堂課" });
    expect(backfilled.status).toBe(201);
    const backfilledId = (await backfilled.json()).session.id as string;
    await addSlots(app.db, backfilledId, [{ date: "2026-12-20", start: "12:10", end: "13:00", room: "B201" }]);

    expect(await copySourceOf(NEXT)).toEqual({ id: backfilledId, name: "補課的堂課" });
    const made = (await (await copyInto(NEXT)).json()).session;
    expect(((await sessionDetail(made.id)).slots as { slot_id: string }[]).map((s) => s.slot_id)).toEqual([
      "2026-12-20_12:10-13:00_B201",
    ]);
  });

  it("takes an 已結束 課堂's 堂課 as the source", async () => {
    const ended = await createSession(app.db, { classId: 56, classSessionId: FAKE_ENDED_CLASS_SESSION_ID, name: "第 4 堂的堂課" });
    await addSlots(app.db, ended.id, [{ date: "2026-12-09", start: "12:10", end: "13:00", room: "C301" }]);

    expect(await copySourceOf(FAKE_CLASS_SESSION_ID)).toEqual({ id: ended.id, name: "第 4 堂的堂課" });
    const made = (await (await copyInto(FAKE_CLASS_SESSION_ID)).json()).session;
    expect((await sessionDetail(made.id)).slots).toHaveLength(1);
  });

  it("skips an earlier 課堂 that has no 堂課", async () => {
    const ended = await createSession(app.db, { classId: 56, classSessionId: FAKE_ENDED_CLASS_SESSION_ID, name: "第 4 堂的堂課" });

    expect(await copySourceOf(NEXT)).toEqual({ id: ended.id, name: "第 4 堂的堂課" });
    expect((await copyInto(NEXT)).status).toBe(201);
  });

  it("ignores a 堂課 whose 課堂 is not in the 班級's list", async () => {
    await createSession(app.db, { classId: 56, classSessionId: 700, name: "不在清單的堂課" });

    expect(await copySourceOf(FAKE_CLASS_SESSION_ID)).toBeNull();
    expect((await copyInto(FAKE_CLASS_SESSION_ID)).status).toBe(400);
  });
});

describe("複製堂課 is one transaction", () => {
  /** A Db whose transactions fail on the step that copies the 教師保留. */
  function failingOnHolds(db: Db): Db {
    const wrap = (inner: Db): Db => ({
      ...inner,
      async query(sql, params) {
        if (/INSERT INTO slot_holds/.test(sql)) throw new Error("disk full");
        return inner.query(sql, params);
      },
      transaction: (fn) => inner.transaction((tx) => fn(wrap(tx))),
    });
    return wrap(db);
  }

  it("leaves no half 堂課 when a step fails, and the 課堂 can still get a 堂課", async () => {
    await makeSource();

    await expect(
      copySession(failingOnHolds(app.db), {
        classId: 56,
        classSessionId: NEXT,
        classSessions: FAKE_CLASSES.monday.classSessions,
        name: "第 6 堂",
        now: new Date(),
      }),
    ).rejects.toThrow("disk full");

    const list = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());
    const next = ((await list.json()).class_sessions as { id: number; session: unknown }[]).find((s) => s.id === NEXT);
    expect(next?.session).toBeNull();
    const retry = await copyInto(NEXT);
    expect(retry.status).toBe(201);
    expect((await sessionDetail((await retry.json()).session.id)).slots).toHaveLength(3);
  });
});
