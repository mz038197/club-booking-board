import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_KEYS, FAKE_TEACHERS, createFakeGateway } from "@/server/router-gateway/fake";
import type { RouterGateway } from "@/server/router-gateway";
import { setupTestApp, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

let app: TestApp;

afterEach(async () => {
  await app.close();
});

const { teacher, otherTeacher, admin } = FAKE_TEACHERS;
const asTeacher = () => ({ cookies: teacherCookie(app, teacher) });

async function createSession(classSessionId: number, extra: Record<string, unknown> = {}, classId = 56) {
  const res = await app.request("POST", `/api/teacher/classes/${classId}/sessions`, {
    ...asTeacher(),
    body: { class_session_id: classSessionId, ...extra },
  });
  expect(res.status).toBe(201);
  return (await res.json()).session as { id: string; name: string; class_session_id: number };
}

async function studentSlots(key: string = FAKE_KEYS.studentA) {
  return app.request("GET", "/api/v1/slots", { key });
}

describe("GET /api/teacher/classes/:classId/sessions — 班級的課堂與它們的堂課", () => {
  beforeEach(async () => {
    app = await setupTestApp();
  });

  it("lists the 課堂 the router answered, each without a 堂課 at first", async () => {
    const res = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());

    expect(res.status).toBe(200);
    const list = (await res.json()).class_sessions as { id: number; session: unknown }[];
    expect(list.map((s) => [s.id, s.session])).toEqual([
      [788, null],
      [789, null],
      [791, null],
    ]);
  });

  it("shows the 堂課 of a 課堂 once it is made", async () => {
    const made = await createSession(789, { name: "12/16 社團教室" });

    const res = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());

    const list = (await res.json()).class_sessions as { id: number }[];
    expect(list.find((s) => s.id === 789)).toEqual({
      id: 789,
      name: "第 5 堂",
      session_at: "2026-12-16T02:00:00+00:00",
      status: "in_progress",
      session: { id: made.id, name: "12/16 社團教室", slot_count: 0 },
      copy_source: null,
    });
  });

  it("refuses another teacher's 班級 with 403 and needs a login", async () => {
    const other = { cookies: teacherCookie(app, otherTeacher) };
    expect((await app.request("GET", "/api/teacher/classes/56/sessions", other)).status).toBe(403);
    expect((await app.request("GET", "/api/teacher/classes/56/sessions")).status).toBe(401);
  });
});

describe("POST /api/teacher/classes/:classId/sessions — 在未開始或進行中的課堂裡建堂課", () => {
  beforeEach(async () => {
    app = await setupTestApp();
  });

  it("makes the 課堂's 堂課, and the student with that 課堂's key enters it right away", async () => {
    expect(await (await studentSlots()).json()).toEqual({
      code: "BOOKING_CLOSED",
      message: "老師還沒開放預約",
    });

    const made = await createSession(789, { name: "12/16 社團教室" });

    expect(made).toMatchObject({ name: "12/16 社團教室", class_session_id: 789 });
    const res = await studentSlots();
    expect(res.status).toBe(200);
    expect((await res.json()).session).toEqual({ id: made.id, name: "12/16 社團教室" });
  });

  it("names the 堂課 after the 課堂 when no name is given", async () => {
    expect(await createSession(789)).toMatchObject({ name: "第 5 堂" });
  });

  it("answers 409 CONFLICT for a second 堂課 in the same 課堂, and keeps the first", async () => {
    const first = await createSession(789, { name: "第一個" });

    const res = await app.request("POST", "/api/teacher/classes/56/sessions", {
      ...asTeacher(),
      body: { class_session_id: 789, name: "第二個" },
    });

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("CONFLICT");
    expect((await (await studentSlots()).json()).session).toEqual({ id: first.id, name: "第一個" });
  });

  it("keeps each 課堂's 堂課 apart: a student enters only the 堂課 of their own 課堂", async () => {
    const monday = await createSession(789, { name: "週一" });
    const res = await app.request("POST", "/api/teacher/classes/57/sessions", {
      cookies: teacherCookie(app, otherTeacher),
      body: { class_session_id: 790, name: "週三" },
    });
    const wednesday = (await res.json()).session;

    expect((await (await studentSlots(FAKE_KEYS.studentA)).json()).session.id).toBe(monday.id);
    expect((await (await studentSlots(FAKE_KEYS.otherClass)).json()).session.id).toBe(wednesday.id);
  });

  it("refuses a 課堂 that is not a 課堂 of this 班級 with 403, and makes nothing", async () => {
    for (const class_session_id of [790, 12345]) {
      const res = await app.request("POST", "/api/teacher/classes/56/sessions", {
        ...asTeacher(),
        body: { class_session_id },
      });
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("FORBIDDEN");
    }
    expect((await studentSlots()).status).toBe(403);
  });

  it("answers 400 INVALID_REQUEST for a missing 課堂 id or a bad name", async () => {
    for (const body of [{}, { class_session_id: "789" }, { class_session_id: 789, name: 5 }, { class_session_id: 789, name: "x".repeat(101) }]) {
      const res = await app.request("POST", "/api/teacher/classes/56/sessions", { ...asTeacher(), body });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("INVALID_REQUEST");
    }
  });

  it("names the problem: a name that is not text, or one that is too long", async () => {
    const send = async (name: unknown) =>
      (
        await (
          await app.request("POST", "/api/teacher/classes/56/sessions", {
            ...asTeacher(),
            body: { class_session_id: 789, name },
          })
        ).json()
      ).message;

    expect(await send(5)).toBe("堂課名稱必須是文字");
    expect(await send("x".repeat(101))).toBe("堂課名稱最多 100 字");
  });

  it("refuses another teacher's 班級 with 403, and lets an admin in", async () => {
    const post = await app.request("POST", "/api/teacher/classes/56/sessions", {
      cookies: teacherCookie(app, otherTeacher),
      body: { class_session_id: 789 },
    });
    expect(post.status).toBe(403);
    expect((await post.json()).code).toBe("FORBIDDEN");

    const byAdmin = await app.request("POST", "/api/teacher/classes/56/sessions", {
      cookies: teacherCookie(app, admin),
      body: { class_session_id: 789, name: "管理員建立" },
    });
    expect(byAdmin.status).toBe(201);
  });
});

describe("a 堂課 whose 課堂 is no longer 進行中 — 課堂已結束", () => {
  let ended: boolean;

  beforeEach(async () => {
    ended = false;
    const fake = createFakeGateway({});
    const gateway: RouterGateway = {
      ...fake,
      async teacherClasses(userId, sid) {
        const answer = await fake.teacherClasses(userId, sid);
        if (!answer.ok || !ended) return answer;
        return { ...answer, classes: answer.classes.map((c) => ({ ...c, classSessions: [] })) };
      },
    };
    app = await setupTestApp({ gateway });
  });

  it("answers 403 CLASS_SESSION_ENDED 「課堂已結束」, apart from 不是你的班級, and leaves the 班級's list", async () => {
    const made = await createSession(789);

    ended = true;

    const detail = await app.request("GET", `/api/teacher/sessions/${made.id}`, asTeacher());
    expect(detail.status).toBe(403);
    expect(await detail.json()).toEqual({ code: "CLASS_SESSION_ENDED", message: "課堂已結束" });
    const list = await app.request("GET", "/api/teacher/classes/56/sessions", asTeacher());
    expect(await list.json()).toEqual({ class_sessions: [] });
  });

  it("refuses the 監看 poll and teacher actions the same way", async () => {
    const made = await createSession(789);

    ended = true;

    const monitor = await app.request("GET", `/api/teacher/sessions/${made.id}/monitor`, asTeacher());
    expect(monitor.status).toBe(403);
    expect((await monitor.json()).code).toBe("CLASS_SESSION_ENDED");
    const pause = await app.request("PUT", `/api/teacher/sessions/${made.id}/pause`, {
      ...asTeacher(),
      body: { paused: true },
    });
    expect(pause.status).toBe(403);
    expect((await pause.json()).code).toBe("CLASS_SESSION_ENDED");
  });

  it("still answers 不是你的班級 (FORBIDDEN) to a teacher who does not manage the 班級", async () => {
    const made = await createSession(789);

    const res = await app.request("GET", `/api/teacher/sessions/${made.id}`, {
      cookies: teacherCookie(app, otherTeacher),
    });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "FORBIDDEN", message: "你沒有管理這個班級的權限" });
  });

  it("lets the teacher in again once the router lists the 課堂 as 進行中 again", async () => {
    const made = await createSession(789);
    ended = true;
    expect((await app.request("GET", `/api/teacher/sessions/${made.id}`, asTeacher())).status).toBe(403);

    ended = false;

    expect((await app.request("GET", `/api/teacher/sessions/${made.id}`, asTeacher())).status).toBe(200);
  });
});
