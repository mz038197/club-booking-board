import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import discovery from "../../../test/fixtures/router/discovery/openid-configuration.json";
import teacherClaims from "../../../test/fixtures/router/id-token/teacher-claims.json";
import { createRouterGateway } from "./real";

const ROUTER = "https://router.test";
// The router contract example, read 5 seconds after it was made.
const NOW_S = teacherClaims.iat + 5;
const NOW_MS = NOW_S * 1000;
const NONCE = teacherClaims.nonce;

const routerKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const strangerKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ecKey = generateKeyPairSync("ec", { namedCurve: "P-256" });

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function idToken(
  claims: Record<string, unknown>,
  opts: { key?: KeyObject; kid?: string | null; alg?: "RS256" | "ES256" } = {},
) {
  const alg = opts.alg ?? "RS256";
  // `kid: null` leaves the kid out of the header.
  const kid = opts.kid === null ? {} : { kid: opts.kid ?? "router-1" };
  const head = b64({ alg, typ: "JWT", ...kid });
  const body = b64(claims);
  const key = opts.key ?? routerKey.privateKey;
  const signature = sign(
    "sha256",
    Buffer.from(`${head}.${body}`),
    alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key,
  );
  return `${head}.${body}.${signature.toString("base64url")}`;
}

const goodClaims: Record<string, unknown> = teacherClaims;

type Call = { url: string; init: RequestInit };

const routerJwk = { ...routerKey.publicKey.export({ format: "jwk" }), kid: "router-1", alg: "RS256", use: "sig" };
const ecJwk = { ...ecKey.publicKey.export({ format: "jwk" }), kid: "router-ec", alg: "ES256", use: "sig" };

/**
 * A router serving discovery, JWKS and a token endpoint that returns `tokenAnswer`.
 * `issuer` is the discovery issuer; `keys` are the JWKS keys.
 */
function oidcRouter(tokenAnswer: () => Response, opts: { issuer?: string; keys?: object[] } = {}) {
  const calls: Call[] = [];
  const jwks = { keys: opts.keys ?? [routerJwk, ecJwk] };
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    if (u === `${ROUTER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: opts.issuer ?? ROUTER,
        authorization_endpoint: `${ROUTER}/oauth/authorize`,
        token_endpoint: `${ROUTER}/oauth/token`,
        jwks_uri: `${ROUTER}/oauth/jwks`,
      });
    }
    if (u === `${ROUTER}/oauth/jwks`) return Response.json(jwks);
    if (u === `${ROUTER}/oauth/token`) return tokenAnswer();
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchFn: fetchFn as typeof fetch };
}

const tokenWith = (token: string) => () =>
  Response.json({ access_token: "ignored", token_type: "Bearer", id_token: token });

function gatewayFor(fetchFn: typeof fetch) {
  return createRouterGateway({
    routerUrl: ROUTER,
    serviceCredential: "svc-secret",
    fetch: fetchFn,
    now: () => NOW_MS,
    log: () => {},
  });
}

const finish = {
  code: "abc",
  codeVerifier: "verifier-123",
  redirectUri: "https://app.test/auth/callback",
  nonce: NONCE,
};

describe("router gateway teacherLoginUrl", () => {
  it("sends the teacher to the router's /oauth/authorize with PKCE, a nonce and scope `openid teacher`", () => {
    const url = new URL(
      gatewayFor(oidcRouter(tokenWith("")).fetchFn).teacherLoginUrl({
        redirectUri: "https://app.test/auth/callback",
        state: "st",
        codeChallenge: "ch",
        nonce: "nn",
      }),
    );
    expect(url.origin + url.pathname).toBe(`${ROUTER}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "club-booking-admin",
      redirect_uri: "https://app.test/auth/callback",
      scope: "openid teacher",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
      nonce: "nn",
    });
  });
});

describe("router gateway signOutUrl", () => {
  it("sends the browser to the router's end_session_endpoint with our client_id and 首頁", () => {
    const url = new URL(
      gatewayFor(oidcRouter(tokenWith("")).fetchFn).signOutUrl({
        postLogoutRedirectUri: "https://app.test/",
      }),
    );

    expect(url.origin + url.pathname).toBe(discovery.end_session_endpoint);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "club-booking-admin",
      post_logout_redirect_uri: "https://app.test/",
    });
  });
});

describe("router gateway completeTeacherLogin", () => {
  it("presents the OAuth client secret when exchanging the code", async () => {
    const router = oidcRouter(tokenWith(idToken(goodClaims)));
    const gateway = createRouterGateway({
      routerUrl: ROUTER,
      serviceCredential: "svc-secret",
      oauthClientSecret: "club-client-secret",
      fetch: router.fetchFn,
      now: () => NOW_MS,
      log: () => {},
    });

    await gateway.completeTeacherLogin(finish);

    const tokenCall = router.calls.find((c) => c.url === `${ROUTER}/oauth/token`)!;
    expect(new URLSearchParams(String(tokenCall.init.body)).get("client_secret")).toBe("club-client-secret");
    // A followed 307/308 would resend the secret to wherever the redirect points.
    expect(tokenCall.init.redirect).toBe("error");
  });

  it("sends no client_secret field when none is configured", async () => {
    const router = oidcRouter(tokenWith(idToken(goodClaims)));

    await gatewayFor(router.fetchFn).completeTeacherLogin(finish);

    const tokenCall = router.calls.find((c) => c.url === `${ROUTER}/oauth/token`)!;
    expect(new URLSearchParams(String(tokenCall.init.body)).has("client_secret")).toBe(false);
  });

  it("exchanges the code with the PKCE verifier and returns the teacher from a valid ID token", async () => {
    const router = oidcRouter(tokenWith(idToken(goodClaims)));

    const result = await gatewayFor(router.fetchFn).completeTeacherLogin(finish);

    expect(result).toEqual({ ok: true, teacher: { userId: 42, displayName: "林老師" }, sid: teacherClaims.sid });
    const tokenCall = router.calls.find((c) => c.url === `${ROUTER}/oauth/token`)!;
    expect(tokenCall.init.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(String(tokenCall.init.body)))).toEqual({
      grant_type: "authorization_code",
      code: "abc",
      redirect_uri: "https://app.test/auth/callback",
      client_id: "club-booking-admin",
      code_verifier: "verifier-123",
    });
  });

  it("accepts an ES256 ID token", async () => {
    const token = idToken(goodClaims, { key: ecKey.privateKey, kid: "router-ec", alg: "ES256" });
    expect(await gatewayFor(oidcRouter(tokenWith(token)).fetchFn).completeTeacherLogin(finish)).toMatchObject({
      ok: true,
    });
  });

  it.each([
    ["signed by another key", idToken(goodClaims, { key: strangerKey.privateKey })],
    ["for another audience", idToken({ ...goodClaims, aud: "agent-builder" })],
    ["from another issuer", idToken({ ...goodClaims, iss: "https://evil.test" })],
    ["expired", idToken({ ...goodClaims, exp: NOW_S - 120 })],
    ["with a non-numeric sub", idToken({ ...goodClaims, sub: "alice" })],
    ["tampered after signing", idToken(goodClaims).replace(/\.[^.]+\./, `.${b64({ ...goodClaims, sub: "1" })}.`)],
    ["unsigned (alg none)", `${b64({ alg: "none" })}.${b64(goodClaims)}.`],
    ["whose iss has a trailing /", idToken({ ...goodClaims, iss: `${ROUTER}/` })],
    ["without iat", idToken({ ...goodClaims, iat: undefined })],
    ["without kid", idToken(goodClaims, { kid: null })],
    ["without nonce", idToken({ ...goodClaims, nonce: undefined })],
    ["with the nonce of another login", idToken({ ...goodClaims, nonce: "n-other-login" })],
    ["without sid", idToken({ ...goodClaims, sid: undefined })],
    ["with a sid that is not an integer", idToken({ ...goodClaims, sid: String(teacherClaims.sid) })],
  ])("refuses an ID token %s", async (_, token) => {
    const result = await gatewayFor(oidcRouter(tokenWith(token)).fetchFn).completeTeacherLogin(finish);
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it("logs why a nonce check failed, but not the nonce", async () => {
    const lines: string[] = [];
    const gateway = createRouterGateway({
      routerUrl: ROUTER,
      serviceCredential: "svc-secret",
      fetch: oidcRouter(tokenWith(idToken({ ...goodClaims, nonce: "n-other-login" }))).fetchFn,
      now: () => NOW_MS,
      log: (line) => lines.push(line),
    });

    await gateway.completeTeacherLogin(finish);

    expect(lines.join("\n")).toMatch(/refused/);
    expect(lines.join("\n")).not.toContain(NONCE);
    expect(lines.join("\n")).not.toContain("n-other-login");
  });

  it("expects ROUTER_URL without its trailing / as the issuer", async () => {
    const gateway = createRouterGateway({
      routerUrl: `${ROUTER}/`,
      serviceCredential: "svc-secret",
      fetch: oidcRouter(tokenWith(idToken(goodClaims))).fetchFn,
      now: () => NOW_MS,
      log: () => {},
    });
    expect(await gateway.completeTeacherLogin(finish)).toMatchObject({ ok: true });
  });

  it.each([
    ["has no alg", { ...routerJwk, alg: undefined }],
    ["has another alg", { ...routerJwk, alg: "RS512" }],
  ])("refuses when the JWKS key with the token's kid %s", async (_, key) => {
    const router = oidcRouter(tokenWith(idToken(goodClaims)), { keys: [key, ecJwk] });
    expect(await gatewayFor(router.fetchFn).completeTeacherLogin(finish)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("refuses when the discovery issuer is not the configured router URL", async () => {
    // The token itself is good: only the discovery answer names another issuer.
    const router = oidcRouter(tokenWith(idToken(goodClaims)), { issuer: "https://evil.test" });
    expect(await gatewayFor(router.fetchFn).completeTeacherLogin(finish)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("refuses when the router rejects the code (invalid_grant)", async () => {
    const router = oidcRouter(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
    expect(await gatewayFor(router.fetchFn).completeTeacherLogin(finish)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("is unavailable when the router errors", async () => {
    const router = oidcRouter(() => new Response("boom", { status: 502 }));
    expect(await gatewayFor(router.fetchFn).completeTeacherLogin(finish)).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});
