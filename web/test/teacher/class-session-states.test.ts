import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FAKE_CLASS_SESSION_ID,
  FAKE_ENDED_CLASS_SESSION_ID,
  FAKE_NEXT_CLASS_SESSION_ID,
  FAKE_TEACHERS,
  createFakeGateway,
} from "@/server/router-gateway/fake";
import type { RouterGateway, Teacher } from "@/server/router-gateway";
import { createSession } from "@/server/sessions";
import { createShareLink } from "@/server/share-links";
import { setupTestApp, TEST_NOW, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

/**
 * 課堂 states (ADR 0008): 班級 56 has 788 「第 4 堂」 (已結束), 789 「第 5 堂」 (進行中) and
 * 791 「第 6 堂」 (未開始). A teacher prepares the 堂課 of a 未開始 課堂 in full.
 */
let app: TestApp;

const { teacher, otherTeacher } = FAKE_TEACHERS;
const UPCOMING = FAKE_NEXT_CLASS_SESSION_ID;
const IN_PROGRESS = FAKE_CLASS_SESSION_ID;
const ENDED = FAKE_ENDED_CLASS_SESSION_ID;
const SLOT = "2026-12-23_12:10-13:00_301";

const call = (method: string, path: string, body?: unknown, who: Teacher = teacher) =>
  app.request(method, path, { cookies: teacherCookie(app, who), body });

afterEach(async () => {
  await app.close();
});

describe("GET /api/teacher/classes/:classId/sessions — every 課堂 with its state", () => {
  it("lists all 課堂 with status and session_at, ordered by start time", async () => {
    // The router answers in start-time order; this one does not, to show the order is ours.
    const fake = createFakeGateway({});
    const gateway: RouterGateway = {
      ...fake,
      async teacherClasses(userId, sid) {
        const answer = await fake.teacherClasses(userId, sid);
        if (!answer.ok) return answer;
        return { ...answer, classes: answer.classes.map((c) => ({ ...c, classSessions: [...c.classSessions].reverse() })) };
      },
    };
    app = await setupTestApp({ gateway });

    const res = await call("GET", "/api/teacher/classes/56/sessions");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      class_sessions: [
        { id: ENDED, name: "第 4 堂", session_at: "2026-12-09T02:00:00+00:00", status: "ended", session: null, copy_source: null },
        { id: IN_PROGRESS, name: "第 5 堂", session_at: "2026-12-16T02:00:00+00:00", status: "in_progress", session: null, copy_source: null },
        { id: UPCOMING, name: "第 6 堂", session_at: "2026-12-23T02:00:00+00:00", status: "upcoming", session: null, copy_source: null },
      ],
    });
  });
});

describe("a 未開始 課堂 — the teacher prepares its 堂課", () => {
  beforeEach(async () => {
    app = await setupTestApp();
  });

  async function prepare(): Promise<string> {
    const res = await call("POST", "/api/teacher/classes/56/sessions", { class_session_id: UPCOMING, name: "下週" });
    expect(res.status).toBe(201);
    return (await res.json()).session.id as string;
  }

  it("makes the 堂課", async () => {
    const res = await call("POST", "/api/teacher/classes/56/sessions", { class_session_id: UPCOMING });

    expect(res.status).toBe(201);
    expect((await res.json()).session).toMatchObject({ class_session_id: UPCOMING, name: "第 6 堂" });
  });

  it("copies the 堂課 of the 進行中 課堂 into it", async () => {
    await createSession(app.db, { classId: 56, classSessionId: IN_PROGRESS, name: "這週" });

    const res = await call("POST", "/api/teacher/classes/56/sessions", { class_session_id: UPCOMING, copy_previous: true });

    expect(res.status).toBe(201);
  });

  it("edits the 可借清單, 教師保留, 預約規則 and 投影顯示設定, and reads the 看板", async () => {
    const id = await prepare();

    const slots = await call("PUT", `/api/teacher/sessions/${id}/slots`, {
      slots: [{ date: "2026-12-23", start: "12:10", end: "13:00", room: "301" }],
    });
    expect(slots.status).toBe(200);
    expect((await call("PUT", `/api/teacher/sessions/${id}/slots/${encodeURIComponent(SLOT)}/hold`, { name: "吉他社" })).status).toBe(200);
    expect((await call("PUT", `/api/teacher/sessions/${id}/rules`, { per_student_limit: 2 })).status).toBe(200);
    expect((await call("PATCH", `/api/teacher/sessions/${id}/display-settings`, { mask_names: true })).status).toBe(200);

    const detail = await call("GET", `/api/teacher/sessions/${id}`);
    expect(detail.status).toBe(200);
    expect((await detail.json()).slots).toEqual([expect.objectContaining({ slot_id: SLOT, status: "booked", booked_by: "吉他社" })]);
    expect((await call("GET", `/api/teacher/sessions/${id}/monitor`)).status).toBe(200);
  });

  it("keeps its 分享連結 invalid until the 課堂 starts", async () => {
    const id = await prepare();
    const made = await call("POST", `/api/teacher/sessions/${id}/share-link`);
    expect(made.status).toBe(201);

    const res = await app.request("GET", `/api/share/${(await made.json()).share_link.token}`);

    expect(res.status).toBe(404);
  });

  it("refuses a teacher who does not manage the 班級 with 403 FORBIDDEN 「你沒有管理這個班級的權限」", async () => {
    const id = await prepare();

    const res = await call("GET", `/api/teacher/sessions/${id}`, undefined, otherTeacher);

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "FORBIDDEN", message: "你沒有管理這個班級的權限" });
  });
});

describe("an 已結束 課堂", () => {
  beforeEach(async () => {
    app = await setupTestApp();
  });

  it("refuses a new 堂課 with 403 CLASS_SESSION_ENDED 「課堂已結束」", async () => {
    for (const body of [{ class_session_id: ENDED }, { class_session_id: ENDED, copy_previous: true }]) {
      const res = await call("POST", "/api/teacher/classes/56/sessions", body);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code: "CLASS_SESSION_ENDED", message: "課堂已結束" });
    }
  });

  it("lets the teacher read its 堂課: 看板, 名冊, 投影監看 and the rest", async () => {
    const session = await createSession(app.db, { classId: 56, classSessionId: ENDED, name: "上週" });

    for (const path of ["", "/monitor", "/roster", "/bookings", "/stats", "/admin-log", "/api-calls", "/share-link"]) {
      const res = await call("GET", `/api/teacher/sessions/${session.id}${path}`);
      expect(res.status, path).toBe(200);
    }
  });

  it("refuses every teacher write to its 堂課 with 403 CLASS_SESSION_ENDED 「課堂已結束」", async () => {
    const session = await createSession(app.db, { classId: 56, classSessionId: ENDED, name: "上週" });
    const base = `/api/teacher/sessions/${session.id}`;
    const slot = encodeURIComponent(SLOT);
    const writes: [string, string, unknown?][] = [
      ["PUT", `${base}/slots`, { slots: [{ date: "2026-12-23", start: "12:10", end: "13:00", room: "301" }] }],
      ["POST", `${base}/slots/generate`, {}],
      ["DELETE", `${base}/slots/${slot}`],
      ["PUT", `${base}/slots/${slot}/hold`, { name: "吉他社" }],
      ["DELETE", `${base}/slots/${slot}/hold`],
      ["DELETE", `${base}/slots/${slot}/poster`],
      ["DELETE", `${base}/bookings/00000000-0000-4000-8000-000000000000`],
      ["PUT", `${base}/rules`, { per_student_limit: 2 }],
      ["PATCH", `${base}/display-settings`, { mask_names: true }],
      ["PUT", `${base}/pause`, { paused: true }],
      ["POST", `${base}/reset`, {}],
      ["POST", `${base}/share-link`],
      ["DELETE", `${base}/share-link`],
    ];

    for (const [method, path, body] of writes) {
      const res = await call(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json(), `${method} ${path}`).toEqual({ code: "CLASS_SESSION_ENDED", message: "課堂已結束" });
    }
  });

  it("keeps a 分享連結 made before the end invalid", async () => {
    const session = await createSession(app.db, { classId: 56, classSessionId: ENDED, name: "上週" });
    const { token } = await createShareLink(app.db, session.id, TEST_NOW);

    const res = await app.request("GET", `/api/share/${token}`);

    expect(res.status).toBe(404);
  });
});

describe("a 堂課 whose 班級 is not in the teacher's list (ADR 0008)", () => {
  /** The fake router after 班級 56 ended as a whole: no teacher lists it, and its 課堂 is not 進行中. */
  function classEnded(): RouterGateway {
    const fake = createFakeGateway({});
    return {
      ...fake,
      async teacherClasses(userId, sid) {
        const answer = await fake.teacherClasses(userId, sid);
        if (!answer.ok) return answer;
        return { ...answer, classes: answer.classes.filter((c) => c.id !== 56) };
      },
      async classSessionStatus() {
        return { ok: true, status: "ended" };
      },
    };
  }

  it("answers 403 CLASS_SESSION_ENDED 「課堂已結束」 to its teacher when the whole 班級 ended", async () => {
    app = await setupTestApp({ gateway: classEnded() });
    const session = await createSession(app.db, { classId: 56, classSessionId: IN_PROGRESS, name: "這週" });

    for (const method of ["GET", "POST"]) {
      const path = method === "GET" ? `/api/teacher/sessions/${session.id}` : `/api/teacher/sessions/${session.id}/reset`;
      const res = await call(method, path, method === "POST" ? {} : undefined);
      expect(res.status, method).toBe(403);
      expect(await res.json(), method).toEqual({ code: "CLASS_SESSION_ENDED", message: "課堂已結束" });
    }
  });

  it("still answers 403 FORBIDDEN 「你沒有管理這個班級的權限」 to another teacher while the 課堂 is 進行中", async () => {
    app = await setupTestApp();
    const session = await createSession(app.db, { classId: 56, classSessionId: IN_PROGRESS, name: "這週" });

    const res = await call("GET", `/api/teacher/sessions/${session.id}`, undefined, otherTeacher);

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "FORBIDDEN", message: "你沒有管理這個班級的權限" });
  });

  it("answers 503 ROUTER_UNAVAILABLE when the router cannot say whether the 課堂 is 進行中", async () => {
    const gateway: RouterGateway = {
      ...classEnded(),
      async classSessionStatus() {
        return { ok: false, reason: "unavailable" };
      },
    };
    app = await setupTestApp({ gateway });
    const session = await createSession(app.db, { classId: 56, classSessionId: IN_PROGRESS, name: "這週" });

    const res = await call("GET", `/api/teacher/sessions/${session.id}`);

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("ROUTER_UNAVAILABLE");
  });
});
