import { createHash, randomBytes } from "node:crypto";
import { ADMIN_PATH, HOME_PATH, type LoginError } from "@/auth/login-paths";
import type { Deps } from "../deps";
import {
  cookieLine,
  LOGIN_COOKIE_PURPOSE,
  readCookie,
  seal,
  teacherSessionCookie,
  unseal,
} from "./teacher-auth";

/**
 * The pending login: holds the OAuth `state`, the PKCE verifier and the `nonce`
 * between /auth/login and /auth/callback. The callback uses it once, then deletes it.
 */
export const LOGIN_COOKIE = "cbb_teacher_login";
const LOGIN_COOKIE_PATH = "/auth";
const LOGIN_SECONDS = 10 * 60;
export const CALLBACK_PATH = "/auth/callback";

function redirect(to: URL, cookies: string[] = [], status = 302): Response {
  const headers = new Headers({ location: to.toString() });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status, headers });
}

/** 192 random bits as base64url, for the `state` and the `nonce` of a login. */
const randomToken = () => randomBytes(24).toString("base64url");

const clearLoginCookie = () => cookieLine(LOGIN_COOKIE, "", { maxAge: 0, path: LOGIN_COOKIE_PATH });

/**
 * 「用 Google 登入」: sends the browser to the router with PKCE (S256), a state and a
 * nonce, each new for this login (router docs/contracts/id-token/README.md, ADR 0110).
 */
export function startTeacherLogin(req: Request, deps: Deps): Response {
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
  const exp = Math.floor(deps.now().getTime() / 1000) + LOGIN_SECONDS;
  const pending = seal({ state, verifier, nonce, exp }, deps.sessionSecret, LOGIN_COOKIE_PURPOSE);
  const loginCookie = cookieLine(LOGIN_COOKIE, pending, {
    maxAge: LOGIN_SECONDS,
    path: LOGIN_COOKIE_PATH,
  });
  const authorizeUrl = deps.gateway.teacherLoginUrl({
    redirectUri: new URL(CALLBACK_PATH, req.url).toString(),
    state,
    codeChallenge,
    nonce,
  });
  return redirect(new URL(authorizeUrl, req.url), [loginCookie]);
}

/**
 * The router's redirect back: checks state, has the gateway exchange the code
 * and verify the ID token, then sets the session cookie with the token's `sid`. The cookie
 * closes with the browser (ADR 0003).
 */
export async function finishTeacherLogin(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const fail = (error: LoginError) => {
    const to = new URL(HOME_PATH, req.url);
    to.searchParams.set("error", error);
    return redirect(to, [clearLoginCookie()]);
  };

  const pending = unseal(readCookie(req, LOGIN_COOKIE), deps.sessionSecret, LOGIN_COOKIE_PURPOSE);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (
    !pending ||
    typeof pending.state !== "string" ||
    typeof pending.verifier !== "string" ||
    typeof pending.nonce !== "string" ||
    typeof pending.exp !== "number" ||
    deps.now().getTime() / 1000 >= pending.exp ||
    !state ||
    state !== pending.state ||
    !code
  ) {
    return fail("login_failed");
  }

  const login = await deps.gateway.completeTeacherLogin({
    code,
    codeVerifier: pending.verifier,
    redirectUri: new URL(CALLBACK_PATH, req.url).toString(),
    nonce: pending.nonce,
  });
  if (!login.ok) return fail(login.reason === "unavailable" ? "router_unavailable" : "login_failed");

  return redirect(new URL(ADMIN_PATH, req.url), [
    teacherSessionCookie({ teacher: login.teacher, sid: login.sid }, deps),
    clearLoginCookie(),
  ]);
}
