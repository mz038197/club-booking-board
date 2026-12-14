import { describe, expect, it } from "vitest";
import accepted from "../../../test/fixtures/router/teacher-classes/accepted.json";
import refused from "../../../test/fixtures/router/teacher-classes/refused.json";
import signedOut from "../../../test/fixtures/router/teacher-classes/signed-out.json";
import teacherClaims from "../../../test/fixtures/router/id-token/teacher-claims.json";
import { createRouterGateway } from "./real";

type Call = { url: string; init: RequestInit };

function routerAnswering(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return answer();
  };
  return { calls, fetchFn: fetchFn as typeof fetch };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function makeGateway(fetchFn: typeof fetch, opts: { now?: () => number; timeoutMs?: number } = {}) {
  return createRouterGateway({
    routerUrl: "https://router.test",
    serviceCredential: "svc-secret",
    fetch: fetchFn,
    now: opts.now,
    timeoutMs: opts.timeoutMs,
    log: () => {},
  });
}

/** The Router Sign-in of teacher 42, as the ID token fixture carries it. */
const SIGN_IN = { userId: 42, sid: teacherClaims.sid };
/** Another Router Sign-in of the same teacher. */
const OTHER_SIGN_IN = { userId: 42, sid: teacherClaims.sid + 1 };
const AT = "2026-12-07T01:00:00+00:00";

describe("router gateway teacherClasses", () => {
  it("asks the router's class lookup with the Service Credential", async () => {
    const router = routerAnswering(() => json(accepted));
    const gateway = makeGateway(router.fetchFn);

    const result = await gateway.teacherClasses(SIGN_IN);

    expect(result).toEqual({
      ok: true,
      isAdmin: false,
      classes: [
        {
          id: 56,
          name: "週一 程式設計",
          classSessions: [
            { id: 299, name: "第 4 堂", sessionAt: "2026-11-30T01:00:00+00:00", status: "ended" },
            { id: 301, name: "第 5 堂", sessionAt: "2026-12-07T01:00:00+00:00", status: "in_progress" },
            { id: 300, name: "第 6 堂", sessionAt: "2026-12-14T01:00:00+00:00", status: "upcoming" },
          ],
        },
        { id: 57, name: "週三 進階班", classSessions: [] },
      ],
    });
    expect(router.calls[0].url).toBe("https://router.test/internal/teacher-classes");
    expect(router.calls[0].init.method).toBe("POST");
    expect(new Headers(router.calls[0].init.headers).get("authorization")).toBe("Bearer svc-secret");
    expect(JSON.parse(String(router.calls[0].init.body))).toEqual({ user_id: 42, sid: SIGN_IN.sid });
  });

  it("passes the admin standing through", async () => {
    const router = routerAnswering(() => json({ ...accepted, is_admin: true }));
    expect(await makeGateway(router.fetchFn).teacherClasses(SIGN_IN)).toMatchObject({
      ok: true,
      isAdmin: true,
    });
  });

  it.each([
    ["no longer a teacher", refused],
    ["signed out of the router (signed_out)", signedOut],
  ])("answers a refusal (%s) as refused, and asks again next time", async (_, answer) => {
    const router = routerAnswering(() => json(answer));
    const gateway = makeGateway(router.fetchFn);

    expect(await gateway.teacherClasses(SIGN_IN)).toEqual({ ok: false, reason: "refused" });
    expect(await gateway.teacherClasses(SIGN_IN)).toEqual({ ok: false, reason: "refused" });
    expect(router.calls).toHaveLength(2);
  });

  it("does not answer one Router Sign-in from the cached pass of another", async () => {
    let answer: unknown = accepted;
    const router = routerAnswering(() => json(answer));
    const gateway = makeGateway(router.fetchFn);

    await gateway.teacherClasses(SIGN_IN);
    answer = signedOut;

    expect(await gateway.teacherClasses(OTHER_SIGN_IN)).toEqual({ ok: false, reason: "refused" });
    expect(JSON.parse(String(router.calls[1].init.body))).toEqual({ user_id: 42, sid: OTHER_SIGN_IN.sid });
  });

  it("caches the answer for 60 seconds per user", async () => {
    let now = 5_000_000;
    const router = routerAnswering(() => json(accepted));
    const gateway = makeGateway(router.fetchFn, { now: () => now });

    await gateway.teacherClasses(SIGN_IN);
    now += 59_999;
    await gateway.teacherClasses(SIGN_IN);
    expect(router.calls).toHaveLength(1);

    await gateway.teacherClasses({ userId: 43, sid: OTHER_SIGN_IN.sid });
    expect(router.calls).toHaveLength(2);

    now += 1;
    await gateway.teacherClasses(SIGN_IN);
    expect(router.calls).toHaveLength(3);
  });

  it("is unavailable (and not cached) on a non-200, unreadable answer, or timeout", async () => {
    const answers = [
      () => json({ detail: "boom" }, 500),
      () => new Response("not json"),
      () => json({ accepted: true, classes: "nope" }),
      () => json({ ...accepted, classes: [{ id: 56, name: "x" }] }),
      ...[
        { id: "301", name: "y", session_at: AT, status: "upcoming" },
        { id: 301, name: "y", status: "upcoming" },
        { id: 301, name: "y", session_at: 5, status: "upcoming" },
        { id: 301, name: "y", session_at: "not a time", status: "upcoming" },
        { id: 301, name: "y", session_at: AT },
        { id: 301, name: "y", session_at: AT, status: "paused" },
      ].map((s) => () => json({ ...accepted, classes: [{ id: 56, name: "x", class_sessions: [s] }] })),
      () => new Promise<Response>(() => {}),
    ];
    for (const answer of answers) {
      const router = routerAnswering(answer);
      const gateway = makeGateway(router.fetchFn, { timeoutMs: 20 });
      expect(await gateway.teacherClasses(SIGN_IN)).toEqual({ ok: false, reason: "unavailable" });
    }
  });
});
