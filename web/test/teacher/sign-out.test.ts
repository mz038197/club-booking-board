import { afterEach, describe, expect, it } from "vitest";
import { seal, TEACHER_COOKIE_PURPOSE } from "@/server/http/teacher-auth";
import type { RouterGateway, TeacherClasses } from "@/server/router-gateway";
import {
  createFakeGateway,
  FAKE_SID,
  FAKE_SIGNED_OUT_SID,
  FAKE_TEACHERS,
  fakeApproveLogin,
} from "@/server/router-gateway/fake";
import { setupTestApp, type TestApp } from "../helpers/app";
import { setCookies, teacherCookie } from "../helpers/teacher";

/**
 * The teacher sign-in follows the Router Sign-in (router ADR 0114, club ADR 0003): the cookie
 * keeps `sid`, Teacher Classes is asked with it, and any refusal that is not an outage signs
 * the teacher out here too.
 */

let app: TestApp;

afterEach(async () => {
  await app.close();
});

/** The fake gateway, except that Teacher Classes answers `answer` and records each question. */
function routerAnswering(answer?: TeacherClasses) {
  const fake = createFakeGateway({});
  const asked: { userId: number; sid: number }[] = [];
  const gateway: RouterGateway = {
    ...fake,
    async teacherClasses(userId, sid) {
      asked.push({ userId, sid });
      return answer ?? fake.teacherClasses(userId, sid);
    },
  };
  return { gateway, asked };
}

async function signInThroughTheRouter(): Promise<Record<string, string>> {
  const start = await app.request("GET", "/auth/login");
  const loginCookie = { cbb_teacher_login: setCookies(start).cbb_teacher_login.value };
  const callback = new URL(fakeApproveLogin(start.headers.get("location")!, FAKE_TEACHERS.teacher.userId));
  const res = await app.request("GET", callback.pathname + callback.search, { cookies: loginCookie });
  expect(new URL(res.headers.get("location")!).pathname).toBe("/admin");
  return { cbb_teacher: setCookies(res).cbb_teacher.value };
}

function expectSignedOut(res: Response) {
  expect(res.status).toBe(401);
  const cleared = setCookies(res).cbb_teacher;
  expect(cleared?.value).toBe("");
  expect(cleared?.line).toMatch(/Max-Age=0/i);
}

describe("the teacher cookie follows the Router Sign-in", () => {
  it("asks Teacher Classes with the sid of the ID token that signed the teacher in", async () => {
    const router = routerAnswering();
    app = await setupTestApp({ gateway: router.gateway });

    const cookies = await signInThroughTheRouter();
    const res = await app.request("GET", "/api/teacher/me", { cookies });

    expect(res.status).toBe(200);
    expect(router.asked).toEqual([{ userId: FAKE_TEACHERS.teacher.userId, sid: FAKE_SID }]);
  });

  it("closes with the browser: the cookie has no Max-Age", async () => {
    app = await setupTestApp();

    const start = await app.request("GET", "/auth/login");
    const callback = new URL(fakeApproveLogin(start.headers.get("location")!, FAKE_TEACHERS.teacher.userId));
    const res = await app.request("GET", callback.pathname + callback.search, {
      cookies: { cbb_teacher_login: setCookies(start).cbb_teacher_login.value },
    });

    const line = setCookies(res).cbb_teacher.line;
    expect(line).not.toMatch(/Max-Age/i);
    expect(line).not.toMatch(/Expires/i);
    expect(line).toMatch(/HttpOnly/i);
  });

  it("signs the teacher out when the router says the Router Sign-in has ended (signed_out)", async () => {
    app = await setupTestApp();

    const res = await app.request("GET", "/api/teacher/me", {
      cookies: teacherCookie(app, FAKE_TEACHERS.teacher, { sid: FAKE_SIGNED_OUT_SID }),
    });

    expectSignedOut(res);
  });

  it("signs the teacher out on any other refusal, such as no longer a teacher", async () => {
    app = await setupTestApp({ gateway: routerAnswering({ ok: false, reason: "refused" }).gateway });

    const res = await app.request("GET", "/api/teacher/classes/56", {
      cookies: teacherCookie(app, FAKE_TEACHERS.teacher),
    });

    expectSignedOut(res);
  });

  it("keeps the cookie and answers 503 when the router cannot answer", async () => {
    app = await setupTestApp({ gateway: routerAnswering({ ok: false, reason: "unavailable" }).gateway });

    const res = await app.request("GET", "/api/teacher/me", {
      cookies: teacherCookie(app, FAKE_TEACHERS.teacher),
    });

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("ROUTER_UNAVAILABLE");
    expect(setCookies(res).cbb_teacher).toBeUndefined();
  });

  it("treats a cookie from before the change (no sid) as signed out, without asking the router", async () => {
    const router = routerAnswering();
    app = await setupTestApp({ gateway: router.gateway });
    const exp = Math.floor(app.deps.now().getTime() / 1000) + 60 * 60;
    const oldCookie = seal({ uid: 42, name: "林老師", exp }, app.deps.sessionSecret, TEACHER_COOKIE_PURPOSE);

    const res = await app.request("GET", "/api/teacher/me", { cookies: { cbb_teacher: oldCookie } });

    expectSignedOut(res);
    expect(router.asked).toEqual([]);
  });

  it("the page path for an ended sign-in clears the cookie and shows 「請先登入」 on the 首頁", async () => {
    app = await setupTestApp();

    const res = await app.request("GET", "/auth/session-ended", {
      cookies: teacherCookie(app, FAKE_TEACHERS.teacher, { sid: FAKE_SIGNED_OUT_SID }),
    });

    expect(res.status).toBe(303);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/");
    expect(to.searchParams.get("notice")).toBe("login_required");
    expect(setCookies(res).cbb_teacher.line).toMatch(/Max-Age=0/i);
  });
});

describe("登出 ends the Router Sign-in", () => {
  it("clears the cookie, then sends the browser to the router's end-session endpoint with a 303", async () => {
    app = await setupTestApp();

    const res = await app.request("POST", "/auth/logout", { cookies: teacherCookie(app, FAKE_TEACHERS.teacher) });

    expect(res.status).toBe(303);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/dev/fake-router/logout");
    expect(Object.fromEntries(to.searchParams)).toEqual({
      client_id: "club-booking-admin",
      post_logout_redirect_uri: "http://localhost/",
    });
    const cleared = setCookies(res).cbb_teacher;
    expect(cleared.value).toBe("");
    expect(cleared.line).toMatch(/Max-Age=0/i);
  });

  it("refuses a 登出 from another origin and keeps the cookie", async () => {
    app = await setupTestApp();

    const res = await app.request("POST", "/auth/logout", {
      origin: "https://quizzes.vanscoding.com",
      cookies: teacherCookie(app, FAKE_TEACHERS.teacher),
    });

    expect(res.status).toBe(403);
    expect(setCookies(res).cbb_teacher).toBeUndefined();
  });
});
