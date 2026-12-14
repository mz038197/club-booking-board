import { createHash, type JsonWebKey } from "node:crypto";
import { verifyIdToken } from "./id-token";
import { ttlCache } from "./ttl-cache";
import {
  INVALID_NOTICE,
  KEY_PREFIX,
  NOT_A_STUDENT_NOTICE,
  TEACHER_OAUTH_CLIENT_ID,
  TEACHER_OAUTH_SCOPE,
  UNAVAILABLE_NOTICE,
  isClassSessionState,
  keyPrefix,
  type ClassSessionRef,
  type ClassSessionStatus,
  type RefusalReason,
  type RouterGateway,
  type StudentKeyCheck,
  type TeacherClass,
  type TeacherClasses,
  type TeacherLogin,
} from "./types";

const KEY_CHECK_PATH = "/internal/key-check";
/** See test/fixtures/router/teacher-classes/README.md. */
const TEACHER_CLASSES_PATH = "/internal/teacher-classes";
/** See test/fixtures/router/class-session-status/README.md. */
const CLASS_SESSION_STATUS_PATH = "/internal/class-session-status";
const AUTHORIZE_PATH = "/oauth/authorize";
/** The router's `end_session_endpoint`; see test/fixtures/router/discovery/README.md. */
const END_SESSION_PATH = "/oauth/logout";
const DISCOVERY_PATH = "/.well-known/openid-configuration";
/** Each router answer (Key Check pass, class lookup, Class Session Status) is cached 60 s. */
const CACHE_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 3_000;
const ROUTER_REASONS: readonly RefusalReason[] = ["invalid", "disabled", "not_started", "expired"];

export type RouterGatewayOptions = {
  routerUrl: string;
  serviceCredential: string;
  /** OAuth Client id of the teacher admin; defaults to `club-booking-admin`. */
  oauthClientId?: string;
  /** Secret of that OAuth Client, presented when exchanging a code. Never logged. */
  oauthClientSecret?: string;
  fetch?: typeof fetch;
  /** Milliseconds; injectable so cache expiry can be tested. */
  now?: () => number;
  timeoutMs?: number;
  log?: (line: string) => void;
};

type Exchange = { status: number; text: string } | { failure: string };

/**
 * Real gateway: the router's Key Check (router ADR 0079/0082/0095), its
 * class lookup and its OpenID Connect `openid teacher` login (router ADR 0094).
 */
export function createRouterGateway(options: RouterGatewayOptions): RouterGateway {
  const baseUrl = options.routerUrl.replace(/\/+$/, "");
  const clientId = options.oauthClientId ?? TEACHER_OAUTH_CLIENT_ID;
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const log = options.log ?? ((line: string) => console.error(line));
  // Only answers with `ok: true` are cached; a failed call is asked again next time.
  const answered = (answer: { ok: boolean }) => answer.ok;
  // SHA-256 of the key -> accepted student. Never the key itself.
  const passes = ttlCache<string, StudentKeyCheck>(CACHE_MS, now);
  // "user id:sid" -> answered class lookup. One Router Sign-in never passes on another's answer.
  const classLookups = ttlCache<string, TeacherClasses>(CACHE_MS, now);
  // 課堂 id -> answered status.
  const statuses = ttlCache<number, ClassSessionStatus>(CACHE_MS, now);

  /** One router request; the whole exchange (headers and body) must finish within the timeout. */
  async function exchange(url: string, init: RequestInit): Promise<Exchange> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve("timeout");
      }, timeoutMs);
    });
    try {
      const request = (async () => {
        const response = await fetchFn(url, { ...init, signal: controller.signal });
        return { status: response.status, text: await response.text() };
      })();
      const outcome = await Promise.race([request, timedOut]);
      if (outcome === "timeout") return { failure: `timed out after ${timeoutMs} ms` };
      return outcome;
    } catch (error) {
      return { failure: error instanceof Error ? error.name : "error" };
    } finally {
      clearTimeout(timer);
    }
  }

  function postService(path: string, body: unknown): Promise<Exchange> {
    return exchange(baseUrl + path, {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.serviceCredential}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }

  async function askKeyCheck(key: string): Promise<StudentKeyCheck> {
    const unavailable = (cause: string): StudentKeyCheck => {
      log(`[router-gateway] Key Check unavailable (${cause}) for key ${keyPrefix(key)}`);
      return { ok: false, reason: "unavailable", message: UNAVAILABLE_NOTICE };
    };
    const outcome = await postService(KEY_CHECK_PATH, { api_key: key });
    if ("failure" in outcome) return unavailable(outcome.failure);
    if (outcome.status !== 200) return unavailable(`HTTP ${outcome.status}`);
    return readKeyCheck(outcome.text) ?? unavailable("unreadable answer");
  }

  async function askClasses(userId: number, sid: number): Promise<TeacherClasses> {
    const unavailable = (cause: string): TeacherClasses => {
      log(`[router-gateway] class lookup unavailable (${cause}) for user ${userId}`);
      return { ok: false, reason: "unavailable" };
    };
    const outcome = await postService(TEACHER_CLASSES_PATH, { user_id: userId, sid });
    if ("failure" in outcome) return unavailable(outcome.failure);
    if (outcome.status !== 200) return unavailable(`HTTP ${outcome.status}`);
    return readClasses(outcome.text) ?? unavailable("unreadable answer");
  }

  async function askStatus(classSessionId: number): Promise<ClassSessionStatus> {
    const unavailable = (cause: string): ClassSessionStatus => {
      log(`[router-gateway] Class Session Status unavailable (${cause}) for 課堂 ${classSessionId}`);
      return { ok: false, reason: "unavailable" };
    };
    const outcome = await postService(CLASS_SESSION_STATUS_PATH, { class_session_id: classSessionId });
    if ("failure" in outcome) return unavailable(outcome.failure);
    if (outcome.status !== 200) return unavailable(`HTTP ${outcome.status}`);
    return readStatus(outcome.text) ?? unavailable("unreadable answer");
  }

  async function getJson(url: string): Promise<Record<string, unknown> | string> {
    const outcome = await exchange(url, { method: "GET", headers: { accept: "application/json" } });
    if ("failure" in outcome) return outcome.failure;
    if (outcome.status !== 200) return `HTTP ${outcome.status}`;
    return parseObject(outcome.text) ?? "unreadable answer";
  }

  return {
    async checkStudentKey(rawKey) {
      const key = (rawKey ?? "").trim();
      if (!key.startsWith(KEY_PREFIX)) {
        return { ok: false, reason: "invalid", message: INVALID_NOTICE };
      }
      const digest = createHash("sha256").update(key).digest("hex");
      return passes.get(digest, () => askKeyCheck(key), answered);
    },

    teacherClasses(userId, sid) {
      return classLookups.get(`${userId}:${sid}`, () => askClasses(userId, sid), answered);
    },

    classSessionStatus(classSessionId) {
      return statuses.get(classSessionId, () => askStatus(classSessionId), answered);
    },

    teacherLoginUrl({ redirectUri, state, codeChallenge, nonce }) {
      const url = new URL(baseUrl + AUTHORIZE_PATH);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: TEACHER_OAUTH_SCOPE,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        nonce,
      }).toString();
      return url.toString();
    },

    signOutUrl({ postLogoutRedirectUri }) {
      const url = new URL(baseUrl + END_SESSION_PATH);
      url.search = new URLSearchParams({
        client_id: clientId,
        post_logout_redirect_uri: postLogoutRedirectUri,
      }).toString();
      return url.toString();
    },

    async completeTeacherLogin({ code, codeVerifier, redirectUri, nonce }) {
      const unavailable = (cause: string): TeacherLogin => {
        log(`[router-gateway] teacher login unavailable (${cause})`);
        return { ok: false, reason: "unavailable" };
      };
      const refused = (cause: string): TeacherLogin => {
        log(`[router-gateway] teacher login refused (${cause})`);
        return { ok: false, reason: "invalid" };
      };

      const discovery = await getJson(baseUrl + DISCOVERY_PATH);
      if (typeof discovery === "string") return unavailable(`discovery: ${discovery}`);
      const { issuer, token_endpoint: tokenEndpoint, jwks_uri: jwksUri } = discovery;
      if (typeof issuer !== "string" || typeof tokenEndpoint !== "string" || typeof jwksUri !== "string") {
        return unavailable("discovery: unreadable answer");
      }
      // The configured router URL is the expected issuer, not discovery (router ADR 0110).
      if (issuer !== baseUrl) return refused("discovery issuer is not ROUTER_URL");

      const token = await exchange(tokenEndpoint, {
        method: "POST",
        redirect: "error", // the body carries the client secret
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: codeVerifier,
          ...(options.oauthClientSecret ? { client_secret: options.oauthClientSecret } : {}),
        }).toString(),
      });
      if ("failure" in token) return unavailable(`token: ${token.failure}`);
      if (token.status === 400 || token.status === 401) return refused(`token: HTTP ${token.status}`);
      if (token.status !== 200) return unavailable(`token: HTTP ${token.status}`);
      const idToken = parseObject(token.text)?.id_token;
      if (typeof idToken !== "string") return unavailable("token: no id_token");

      const jwks = await getJson(jwksUri);
      if (typeof jwks === "string") return unavailable(`jwks: ${jwks}`);
      if (!Array.isArray(jwks.keys)) return unavailable("jwks: unreadable answer");

      const claims = verifyIdToken(idToken, {
        issuer: baseUrl,
        audience: clientId,
        now: now(),
        keys: jwks.keys as JsonWebKey[],
      });
      if (!claims) return refused("ID token signature or claims");
      // The nonce of this login must be in the token (router ADR 0110). Never log it.
      if (typeof claims.nonce !== "string") return refused("ID token has no nonce");
      if (claims.nonce !== nonce) return refused("ID token nonce is not the nonce of this login");
      const sub = claims.sub;
      if (typeof sub !== "string" || !/^\d+$/.test(sub)) return refused("ID token sub");
      // The Router Sign-in that made the token (router ADR 0114); Teacher Classes asks with it.
      const sid = claims.sid;
      if (!isInt(sid)) return refused("ID token sid");
      const userId = Number(sub);
      const displayName =
        typeof claims.name === "string" && claims.name.trim() !== "" ? claims.name : `教師 ${userId}`;
      return { ok: true, teacher: { userId, displayName }, sid };
    },
  };
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Parses a Key Check 200 body; `null` when it does not match the contract. */
function readKeyCheck(text: string): StudentKeyCheck | null {
  const b = parseObject(text);
  if (!b) return null;

  if (b.accepted === false) {
    if (typeof b.message !== "string" || typeof b.reason !== "string") return null;
    const reason = (ROUTER_REASONS as readonly string[]).includes(b.reason)
      ? (b.reason as RefusalReason)
      : "invalid";
    return { ok: false, reason, message: b.message };
  }
  if (b.accepted !== true) return null;
  if (b.kind === "personal") {
    return { ok: false, reason: "not_a_student", message: NOT_A_STUDENT_NOTICE };
  }
  if (b.kind !== "classroom") return null;
  const studentId = b.student_id;
  const classId = b.class_id;
  const classSessionId = b.class_session_id;
  if (!isInt(studentId) || !isInt(classId) || !isInt(classSessionId)) return null;
  // display_name arrives with router ADR 0095; until then fall back to the id.
  const displayName =
    typeof b.display_name === "string" && b.display_name.trim() !== ""
      ? b.display_name
      : `學生 ${studentId}`;
  return { ok: true, student: { studentId, classId, classSessionId, displayName } };
}

/**
 * Parses a class lookup 200 body. Every refusal (`not_a_teacher`, `signed_out` of router
 * ADR 0114, or another reason) is `refused`. `null` when unreadable.
 */
function readClasses(text: string): TeacherClasses | null {
  const b = parseObject(text);
  if (!b) return null;
  if (b.accepted === false) return { ok: false, reason: "refused" };
  if (typeof b.is_admin !== "boolean" || !Array.isArray(b.classes)) return null;
  const classes: TeacherClass[] = [];
  for (const c of b.classes as unknown[]) {
    const ref = readRef(c);
    const sessions = (c as Record<string, unknown> | null)?.class_sessions;
    if (!ref || !Array.isArray(sessions)) return null;
    const classSessions: ClassSessionRef[] = [];
    for (const s of sessions as unknown[]) {
      const session = readClassSession(s);
      if (!session) return null;
      classSessions.push(session);
    }
    classes.push({ ...ref, classSessions });
  }
  return { ok: true, isAdmin: b.is_admin, classes };
}

/**
 * Parses a Class Session Status 200 body (`in_progress` and `status`, router ADR 0104);
 * `null` when it does not match the contract. A router before ADR 0104 sends no `status`:
 * then `in_progress` alone decides (`true` is 進行中, `false` is 已結束), so this app may
 * deploy first. A `status` that is unknown or disagrees with `in_progress` is `null`.
 */
function readStatus(text: string): ClassSessionStatus | null {
  const b = parseObject(text);
  if (!b || typeof b.in_progress !== "boolean") return null;
  if (b.status === undefined) return { ok: true, status: b.in_progress ? "in_progress" : "ended" };
  if (!isClassSessionState(b.status)) return null;
  if (b.in_progress !== (b.status === "in_progress")) return null;
  return { ok: true, status: b.status };
}

/**
 * `{ id, name, session_at, status }` (router ADR 0104), or `null`. `session_at` must be a
 * time; `status` must be one of the three states.
 */
function readClassSession(value: unknown): ClassSessionRef | null {
  const ref = readRef(value);
  if (!ref) return null;
  const { session_at: sessionAt, status } = value as Record<string, unknown>;
  if (typeof sessionAt !== "string" || Number.isNaN(Date.parse(sessionAt))) return null;
  if (!isClassSessionState(status)) return null;
  return { ...ref, sessionAt, status };
}

/** `{ id: integer, name: string }`, or `null`. */
function readRef(value: unknown): { id: number; name: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, name } = value as Record<string, unknown>;
  return isInt(id) && typeof name === "string" ? { id, name } : null;
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}
