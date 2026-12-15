import { afterEach, describe, expect, it, vi } from "vitest";
import { FAKE_KEYS, FAKE_TEACHERS, createFakeGateway } from "@/server/router-gateway/fake";
import { createRouterGateway } from "@/server/router-gateway/real";
import type { ClassSessionStatus, RouterGateway, Teacher } from "@/server/router-gateway";
import { addSlots, createSession } from "@/server/sessions";
import { SHARE_LINK_GONE } from "@/server/share-links";
import { setupTestApp, type TestApp } from "../helpers/app";
import { postBooking } from "../helpers/bookings";
import { teacherCookie } from "../helpers/teacher";

let app: TestApp;

afterEach(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

const { teacher } = FAKE_TEACHERS;
const SLOT_301 = "2026-12-16_12:10-13:00_301";

/** 課堂 789 of 班級 56 (林老師) with a 堂課 of two 可借格; 課堂 790 is of 班級 57. */
async function classWithSession(name = "12/16 第一堂", classSessionId = 789) {
  const classId = classSessionId === 789 ? 56 : 57;
  const session = await createSession(app.db, { classId, classSessionId, name });
  await addSlots(app.db, session.id, [
    { date: "2026-12-16", start: "12:10", end: "13:00", room: "301" },
    { date: "2026-12-16", start: "12:10", end: "13:00", room: "302" },
  ]);
  return session;
}

function asTeacher(method: string, path: string, who: Teacher = teacher) {
  return app.request(method, path, { cookies: teacherCookie(app, who) });
}

async function generate(
  sessionId: string,
  who: Teacher = teacher,
): Promise<{ token: string; url: string; expires_at: string }> {
  const res = await asTeacher("POST", `/api/teacher/sessions/${sessionId}/share-link`, who);
  expect(res.status).toBe(201);
  return (await res.json()).share_link;
}

describe("學生分享連結 — 拿到連結就能看", () => {
  it("shows the 堂課's board with full 顯示名稱 to anyone holding the link, without login", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    await app.request("PATCH", `/api/teacher/sessions/${session.id}/display-settings`, {
      cookies: teacherCookie(app, teacher),
      body: { mask_names: true },
    });
    await postBooking(app, FAKE_KEYS.studentA, SLOT_301, { club: "吉他社" });

    const link = await generate(session.id);
    const res = await app.request("GET", `/api/share/${link.token}`);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.session).toEqual({ id: session.id, name: "12/16 第一堂" });
    expect(body.slots).toHaveLength(2);
    expect(body.slots.find((s: { slot_id: string }) => s.slot_id === SLOT_301)).toMatchObject({
      status: "booked",
      booked_by: "07王小明",
      club: "吉他社",
    });
    expect(body).not.toHaveProperty("roster");
    expect(body).not.toHaveProperty("calls");
  });

  it("shows each 預約's 海報, while a 教師保留 stays a plain 已借", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    const booked = await postBooking(app, FAKE_KEYS.studentA, SLOT_301);
    const { booking_id } = await booked.json();
    const poster = { title: "吉他社迎新", body: "歡迎大家來吉他社玩，自備撥片，現場有老師帶大家彈第一首歌！" };
    const written = await app.request("POST", `/api/v1/bookings/${booking_id}/poster`, {
      key: FAKE_KEYS.studentA,
      body: poster,
    });
    expect(written.status).toBe(200);
    const SLOT_302 = "2026-12-16_12:10-13:00_302";
    const hold = await app.request("PUT", `/api/teacher/sessions/${session.id}/slots/${SLOT_302}/hold`, {
      cookies: teacherCookie(app, teacher),
      body: { name: "社團博覽會" },
    });
    expect(hold.status).toBeLessThan(300);

    const link = await generate(session.id);
    const res = await app.request("GET", `/api/share/${link.token}`);

    const slots = (await res.json()).slots as Record<string, unknown>[];
    expect(slots.find((s) => s.slot_id === SLOT_301)).toMatchObject({ status: "booked", poster });
    const held = slots.find((s) => s.slot_id === SLOT_302);
    expect(held).toEqual({
      slot_id: SLOT_302,
      date: "2026-12-16",
      start: "12:10",
      end: "13:00",
      room: "302",
      status: "booked",
      booked_by: "社團博覽會",
      club: "社團博覽會",
    });
  });
});

describe("學生分享連結 — 失效", () => {
  it("stops working 12 hours after it was made, and the admin shows the remaining time until then", async () => {
    let clock = new Date("2026-12-16T03:00:00Z");
    app = await setupTestApp({ now: () => clock });
    const session = await classWithSession();

    const link = await generate(session.id);
    expect(link.expires_at).toBe("2026-12-16T15:00:00.000Z");

    clock = new Date("2026-12-16T14:59:59Z");
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(200);
    const status = await asTeacher("GET", `/api/teacher/sessions/${session.id}/share-link`);
    expect((await status.json()).share_link).toEqual({
      created_at: "2026-12-16T03:00:00.000Z",
      expires_at: "2026-12-16T15:00:00.000Z",
    });

    clock = new Date("2026-12-16T15:00:00Z");
    const res = await app.request("GET", `/api/share/${link.token}`);
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("NOT_FOUND");
    const after = await asTeacher("GET", `/api/teacher/sessions/${session.id}/share-link`);
    expect((await after.json()).share_link).toBeNull();
  });

  it("kills the old link at once when the teacher regenerates it", async () => {
    app = await setupTestApp();
    const session = await classWithSession();

    const old = await generate(session.id);
    const fresh = await generate(session.id);

    expect(fresh.token).not.toBe(old.token);
    expect((await app.request("GET", `/api/share/${old.token}`)).status).toBe(404);
    expect((await app.request("GET", `/api/share/${fresh.token}`)).status).toBe(200);
  });

  it("kills the link at once when the teacher closes it", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    const link = await generate(session.id);

    const res = await asTeacher("DELETE", `/api/teacher/sessions/${session.id}/share-link`);

    expect(res.status).toBe(204);
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(404);
    const status = await asTeacher("GET", `/api/teacher/sessions/${session.id}/share-link`);
    expect((await status.json()).share_link).toBeNull();
  });

  it("answers 404 for made-up tokens", async () => {
    app = await setupTestApp();
    await classWithSession();

    for (const token of ["x", "A".repeat(43), "not a token at all"]) {
      const res = await app.request("GET", `/api/share/${encodeURIComponent(token)}`);
      expect(res.status).toBe(404);
    }
  });

  it("keeps one 堂課's link separate from another's", async () => {
    app = await setupTestApp();
    const first = await classWithSession("第一堂");
    const firstLink = await generate(first.id);
    const second = await classWithSession("第二堂", 790);

    await generate(second.id, FAKE_TEACHERS.admin);

    const res = await app.request("GET", `/api/share/${firstLink.token}`);
    expect(res.status).toBe(200);
    expect((await res.json()).session.name).toBe("第一堂");
  });
});

describe("學生分享連結 — 跟著課堂失效 (ADR 0007)", () => {
  /** The fake gateway, but with 課堂 status set by the test. */
  function gatewayWithStatus(status: () => ClassSessionStatus): RouterGateway {
    return { ...createFakeGateway({}), classSessionStatus: async () => status() };
  }

  it("works while the 課堂 is in progress", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    const link = await generate(session.id);

    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(200);
  });

  it("answers like an expired link once the 課堂 is no longer in progress", async () => {
    let status: ClassSessionStatus = { ok: true, status: "in_progress" };
    app = await setupTestApp({ gateway: gatewayWithStatus(() => status) });
    const session = await classWithSession();
    const link = await generate(session.id);
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(200);

    status = { ok: true, status: "ended" };
    const res = await app.request("GET", `/api/share/${link.token}`);

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND", message: SHARE_LINK_GONE });
  });

  it("asks the router about the link's own 課堂", async () => {
    const asked: number[] = [];
    const gateway: RouterGateway = {
      ...createFakeGateway({}),
      classSessionStatus: async (id) => {
        asked.push(id);
        return id === 789 ? { ok: true, status: "in_progress" } : { ok: true, status: "ended" };
      },
    };
    app = await setupTestApp({ gateway });
    const ours = await classWithSession("第一堂", 789);
    const other = await classWithSession("第二堂", 790);
    const ourLink = await generate(ours.id);
    const otherLink = await generate(other.id, FAKE_TEACHERS.admin);

    expect((await app.request("GET", `/api/share/${ourLink.token}`)).status).toBe(200);
    expect((await app.request("GET", `/api/share/${otherLink.token}`)).status).toBe(404);
    expect(asked).toEqual([789, 790]);
  });

  it("follows the router within 60 seconds", async () => {
    let now = new Date("2026-12-16T03:00:00Z");
    let inProgress = true;
    const real = createRouterGateway({
      routerUrl: "https://router.test",
      serviceCredential: "svc",
      fetch: (async () =>
        Response.json({ in_progress: inProgress, status: inProgress ? "in_progress" : "ended", class_session_id: 789 })) as unknown as typeof fetch,
      now: () => now.getTime(),
      log: () => {},
    });
    // Teacher login and class lookups stay on the fake; only the 課堂 status is real.
    app = await setupTestApp({
      gateway: { ...createFakeGateway({}), classSessionStatus: real.classSessionStatus },
      now: () => now,
    });
    const session = await classWithSession();
    const link = await generate(session.id);
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(200);

    inProgress = false; // the 課堂 ends in the router
    now = new Date("2026-12-16T03:00:30Z");
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(200);

    now = new Date("2026-12-16T03:01:00Z");
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(404);
  });

  it("answers 503 ROUTER_UNAVAILABLE, not 失效, when the router cannot answer", async () => {
    let status: ClassSessionStatus = { ok: true, status: "in_progress" };
    app = await setupTestApp({ gateway: gatewayWithStatus(() => status) });
    const session = await classWithSession();
    const link = await generate(session.id);

    status = { ok: false, reason: "unavailable" };
    const res = await app.request("GET", `/api/share/${link.token}`);

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("ROUTER_UNAVAILABLE");

    status = { ok: true, status: "in_progress" };
    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(200);
  });

  it("does not ask the router for an expired or unknown link", async () => {
    let clock = new Date("2026-12-16T03:00:00Z");
    let asked = 0;
    app = await setupTestApp({
      gateway: gatewayWithStatus(() => {
        asked += 1;
        return { ok: false, reason: "unavailable" };
      }),
      now: () => clock,
    });
    const session = await classWithSession();
    const link = await generate(session.id);
    clock = new Date("2026-12-16T15:00:00Z");

    expect((await app.request("GET", `/api/share/${link.token}`)).status).toBe(404);
    expect((await app.request("GET", `/api/share/${"A".repeat(43)}`)).status).toBe(404);
    expect(asked).toBe(0);
  });
});

describe("學生分享連結 — 唯讀", () => {
  it("offers no write method on the share endpoint", async () => {
    const mod: Record<string, unknown> = await import("@/app/api/share/[token]/route");
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(mod[method]).toBeUndefined();
  });

  it("does not let the link holder act as a teacher", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    const link = await generate(session.id);

    const res = await app.request("POST", `/api/teacher/sessions/${session.id}/share-link`, {
      headers: { authorization: `Bearer ${link.token}` },
    });

    expect(res.status).toBe(401);
  });
});

describe("學生分享連結 — 教師後台", () => {
  it("needs a teacher login and the 班級", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    const path = `/api/teacher/sessions/${session.id}/share-link`;

    for (const method of ["GET", "POST", "DELETE"]) {
      expect((await app.request(method, path)).status).toBe(401);
      const res = await asTeacher(method, path, FAKE_TEACHERS.otherTeacher);
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("FORBIDDEN");
    }
    expect((await asTeacher("POST", path, FAKE_TEACHERS.admin)).status).toBe(201);
  });

  it("answers 404 for an unknown 堂課", async () => {
    app = await setupTestApp();

    const res = await asTeacher("POST", "/api/teacher/sessions/00000000-0000-4000-8000-000000000000/share-link");

    expect(res.status).toBe(404);
  });

  it("hands out a share URL on this site", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
    app = await setupTestApp();
    const session = await classWithSession();

    const link = await generate(session.id);

    expect(link.url).toBe(`http://localhost/share/${link.token}`);
    expect(link.token.length).toBeGreaterThanOrEqual(43);
  });

  it("builds the share URL on PUBLIC_BASE_URL, not the origin the teacher came in on", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://booking.example.org/");
    app = await setupTestApp();
    const session = await classWithSession();

    // The browser is on PUBLIC_BASE_URL (teacher writes require it); the request arrives on http://localhost.
    const res = await app.request("POST", `/api/teacher/sessions/${session.id}/share-link`, {
      cookies: teacherCookie(app, teacher),
      origin: "https://booking.example.org",
    });
    expect(res.status).toBe(201);
    const link = (await res.json()).share_link;

    expect(link.url).toBe(`https://booking.example.org/share/${link.token}`);
  });

  it("logs a new link (not 重新產生) when the previous one had already expired", async () => {
    let clock = new Date("2026-12-16T03:00:00Z");
    app = await setupTestApp({ now: () => clock });
    const session = await classWithSession();
    await generate(session.id);
    clock = new Date("2026-12-16T16:00:00Z"); // 13 h later: the first link is dead

    await generate(session.id);

    const res = await asTeacher("GET", `/api/teacher/sessions/${session.id}/admin-log`);
    const messages = (await res.json()).entries.map((e: { message: string }) => e.message);
    expect(messages).toEqual(["已產生分享連結（12 小時後失效）", "已產生分享連結（12 小時後失效）"]);
  });

  it("never stores the token itself", async () => {
    app = await setupTestApp();
    const session = await classWithSession();
    const link = await generate(session.id);

    // Whole-database scan, independent of the table layout (the AC is about storage).
    const tables = await app.db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    expect(tables.length).toBeGreaterThan(0);
    for (const { table_name } of tables) {
      const rows = await app.db.query(`SELECT * FROM "${table_name}"`);
      expect(JSON.stringify(rows)).not.toContain(link.token);
    }
  });
});
