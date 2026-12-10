import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_TEACHERS } from "@/server/router-gateway/fake";
import { createSession, type Session } from "@/server/sessions";
import { setupTestApp, type TestApp } from "../helpers/app";
import { teacherCookie } from "../helpers/teacher";

/** Teacher writes and 登出 answer only requests from this app's public origin (VC-75, `requireSameOrigin`). */

let app: TestApp;
let session: Session;

const { teacher } = FAKE_TEACHERS;

beforeEach(async () => {
  app = await setupTestApp();
  session = await createSession(app.db, { classId: 56, classSessionId: 789, name: "12/16 第一堂" });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

const pausePath = () => `/api/teacher/sessions/${session.id}/pause`;

function pause(origin: string | null) {
  return app.request("PUT", pausePath(), { cookies: teacherCookie(app, teacher), body: { paused: true }, origin });
}

describe("teacher writes — Origin check", () => {
  it("refuses a write from another *.vanscoding.com site with 403 FORBIDDEN", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com");

    const res = await pause("https://quizzes.vanscoding.com");

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "FORBIDDEN", message: "請從本站的教師後台操作" });
  });

  it("accepts a write from the app's public origin (PUBLIC_BASE_URL)", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com/");

    const res = await pause("https://club.vanscoding.com");

    expect(res.status).toBe(200);
  });

  it("compares origins, not strings: a PUBLIC_BASE_URL with the default port and a path matches", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com:443/admin");

    const res = await pause("https://club.vanscoding.com");

    expect(res.status).toBe(200);
  });

  it("refuses a 登出 from another *.vanscoding.com site and keeps the session cookie", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com");

    const res = await app.request("POST", "/auth/logout", { origin: "https://quizzes.vanscoding.com" });

    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("refuses a write with no Origin header", async () => {
    const res = await pause(null);

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("FORBIDDEN");
  });

  it("refuses a cross-site write before the session is changed", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com");
    await pause("https://quizzes.vanscoding.com");

    const res = await app.request("GET", `/api/teacher/sessions/${session.id}`, {
      cookies: teacherCookie(app, teacher),
    });

    expect((await res.json()).session.paused).toBe(false);
  });

  it("does not check reads: a GET with another Origin still answers", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com");

    const res = await app.request("GET", `/api/teacher/sessions/${session.id}`, {
      cookies: teacherCookie(app, teacher),
      origin: "https://quizzes.vanscoding.com",
    });

    expect(res.status).toBe(200);
  });

  it("refuses a cross-site write to a 班級 route (POST /api/teacher/classes/:classId/sessions)", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club.vanscoding.com");

    const res = await app.request("POST", "/api/teacher/classes/56/sessions", {
      cookies: teacherCookie(app, teacher),
      body: { class_session_id: 789, name: "12/16 第二堂" },
      origin: "https://quizzes.vanscoding.com",
    });

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("FORBIDDEN");
  });
});
