import { describe, expect, it } from "vitest";
import badRequest from "../../../test/fixtures/router/class-session-status/bad-request.json";
import inProgress from "../../../test/fixtures/router/class-session-status/in-progress.json";
import ended from "../../../test/fixtures/router/class-session-status/ended.json";
import unauthorized from "../../../test/fixtures/router/class-session-status/unauthorized.json";
import upcoming from "../../../test/fixtures/router/class-session-status/upcoming.json";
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

describe("router gateway classSessionStatus", () => {
  it("asks the router's Class Session Status with the Service Credential", async () => {
    const router = routerAnswering(() => json(inProgress));

    const result = await makeGateway(router.fetchFn).classSessionStatus(301);

    expect(result).toEqual({ ok: true, status: "in_progress" });
    expect(router.calls[0].url).toBe("https://router.test/internal/class-session-status");
    expect(router.calls[0].init.method).toBe("POST");
    expect(new Headers(router.calls[0].init.headers).get("authorization")).toBe("Bearer svc-secret");
    expect(JSON.parse(String(router.calls[0].init.body))).toEqual({ class_session_id: 301 });
  });

  it("reads a 課堂 that is 未開始 and one that is 已結束 (router ADR 0104)", async () => {
    const early = routerAnswering(() => json(upcoming));
    const over = routerAnswering(() => json(ended));

    expect(await makeGateway(early.fetchFn).classSessionStatus(303)).toEqual({ ok: true, status: "upcoming" });
    expect(await makeGateway(over.fetchFn).classSessionStatus(302)).toEqual({ ok: true, status: "ended" });
  });

  it("falls back to in_progress when a router before ADR 0104 sends no status", async () => {
    const open = routerAnswering(() => json({ in_progress: true, class_session_id: 301 }));
    const over = routerAnswering(() => json({ in_progress: false, class_session_id: 302 }));

    expect(await makeGateway(open.fetchFn).classSessionStatus(301)).toEqual({ ok: true, status: "in_progress" });
    expect(await makeGateway(over.fetchFn).classSessionStatus(302)).toEqual({ ok: true, status: "ended" });
  });

  it("caches each answer for 60 seconds per 課堂", async () => {
    let now = 5_000_000;
    const router = routerAnswering(() => json(ended));
    const gateway = makeGateway(router.fetchFn, { now: () => now });

    await gateway.classSessionStatus(302);
    now += 59_999;
    await gateway.classSessionStatus(302);
    expect(router.calls).toHaveLength(1);

    await gateway.classSessionStatus(303);
    expect(router.calls).toHaveLength(2);

    now += 1;
    await gateway.classSessionStatus(302);
    expect(router.calls).toHaveLength(3);
  });

  it("is unavailable (and not cached) on 400, 401, other non-200, an unreadable answer, or timeout", async () => {
    const answers = [
      () => json(badRequest, 400),
      () => json(unauthorized, 401),
      () => json({ detail: "boom" }, 500),
      () => new Response("not json"),
      () => json({ in_progress: "yes", class_session_id: 301 }),
      () => json({ in_progress: true, status: "ended", class_session_id: 302 }),
      () => json({ in_progress: false, status: "in_progress", class_session_id: 301 }),
      () => json({ in_progress: false, status: "paused", class_session_id: 302 }),
      () => new Promise<Response>(() => {}),
    ];
    for (const answer of answers) {
      const router = routerAnswering(answer);
      const gateway = makeGateway(router.fetchFn, { timeoutMs: 20 });
      expect(await gateway.classSessionStatus(301)).toEqual({ ok: false, reason: "unavailable" });
      await gateway.classSessionStatus(301);
      expect(router.calls).toHaveLength(2);
    }
  });
});
