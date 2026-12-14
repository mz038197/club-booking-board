/**
 * The router gateway is the only module that talks to the router
 * (ai.vanscoding.com). Everything else depends on this interface.
 */

export type Student = {
  studentId: number;
  classId: number;
  classSessionId: number;
  displayName: string;
};

/**
 * `invalid` / `disabled` / `not_started` / `expired` come from the router;
 * `not_a_student` means the key is a Personal API Key (a teacher's);
 * `unavailable` means the router could not answer.
 */
export type RefusalReason =
  | "invalid"
  | "disabled"
  | "not_started"
  | "expired"
  | "not_a_student"
  | "unavailable";

export type StudentKeyCheck =
  | { ok: true; student: Student }
  | { ok: false; reason: RefusalReason; message: string };

/** A teacher (or admin) signed in through the router's `openid teacher` scope. */
export type Teacher = {
  userId: number;
  displayName: string;
};

/** One Router Sign-in of a user: the user id and the `sid` of the ID token (router ADR 0114). */
export type RouterSignIn = { userId: number; sid: number };

export type ClassRef = { id: number; name: string };

/**
 * The state of a 課堂, decided by the router (router ADR 0104): 未開始, 進行中, 已結束.
 * This app never decides a 課堂's state from times; it only orders 課堂 by `session_at` (ADR 0008).
 */
export const CLASS_SESSION_STATES = ["upcoming", "in_progress", "ended"] as const;
export type ClassSessionState = (typeof CLASS_SESSION_STATES)[number];

export function isClassSessionState(value: unknown): value is ClassSessionState {
  return (CLASS_SESSION_STATES as readonly unknown[]).includes(value);
}

/**
 * A 課堂 of a 班級 (router Class Session). Its id is the Key Check's `class_session_id`.
 * `sessionAt` is its start time as the router sent it (ISO 8601).
 */
export type ClassSessionRef = { id: number; name: string; sessionAt: string; status: ClassSessionState };

/** A 班級 in progress with all its 課堂 (may be none), each with its state. */
export type TeacherClass = ClassRef & { classSessions: ClassSessionRef[] };

/**
 * Which 班級 a user may manage: only the 進行中 ones (router ADR 0101, 0103), each with
 * all its 課堂 and their state (router ADR 0104). An admin gets every 進行中 班級.
 * `refused`: the router refused: the user is not a teacher or admin, or the Router Sign-in
 * ended (`signed_out`, router ADR 0114). The teacher is then signed out.
 * `unavailable`: the router could not answer.
 */
export type TeacherClasses =
  | { ok: true; isAdmin: boolean; classes: TeacherClass[] }
  | { ok: false; reason: "refused" | "unavailable" };

/**
 * The state of one 課堂 (router Class Session Status, router ADR 0102, 0104). It is 進行中
 * exactly when `status` is `in_progress`. A 課堂 that does not exist is answered like an 已結束 one.
 */
export type ClassSessionStatus =
  | { ok: true; status: ClassSessionState }
  | { ok: false; reason: "unavailable" };

/**
 * `sid`: the id of the Router Sign-in that made the ID token (router ADR 0114).
 * `invalid`: the code, PKCE verifier or ID token was not accepted.
 */
export type TeacherLogin =
  | { ok: true; teacher: Teacher; sid: number }
  | { ok: false; reason: "invalid" | "unavailable" };

export type TeacherLoginStart = {
  /** Our callback URL, registered with the router for the OAuth Client. */
  redirectUri: string;
  state: string;
  /** PKCE S256 challenge of the verifier kept in the login cookie. */
  codeChallenge: string;
  /** New for each login; kept in the login cookie, then checked in the ID token (router ADR 0110). */
  nonce: string;
};

export type TeacherLoginFinish = {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  /** The nonce kept in the login cookie; the ID token's `nonce` must equal it. Never logged. */
  nonce: string;
};

export interface RouterGateway {
  checkStudentKey(key: string | null): Promise<StudentKeyCheck>;
  /** Where to send the browser for 「用 Google 登入」 (router `/oauth/authorize`). */
  teacherLoginUrl(start: TeacherLoginStart): string;
  /**
   * Where 登出 sends the browser: the router's end-session endpoint (router ADR 0114), which
   * ends the Router Sign-in and signs the browser out of Google. It does not come back here.
   */
  signOutUrl(end: { postLogoutRedirectUri: string }): string;
  /** Exchanges the authorization code for an ID token and verifies it, its nonce included (router ADR 0110). */
  completeTeacherLogin(finish: TeacherLoginFinish): Promise<TeacherLogin>;
  /**
   * The 進行中 班級 (with all their 課堂 and states) a user may manage, asked with our Service
   * Credential and the `sid` of the Router Sign-in (router ADR 0114); a pass is cached 60 s.
   */
  teacherClasses(signIn: RouterSignIn): Promise<TeacherClasses>;
  /** Whether a 課堂 is 進行中, and its state, asked with our Service Credential; cached 60 s. */
  classSessionStatus(classSessionId: number): Promise<ClassSessionStatus>;
}

/** OAuth Client id of the teacher admin, registered in the router (router ADR 0094). */
export const TEACHER_OAUTH_CLIENT_ID = "club-booking-admin";
export const TEACHER_OAUTH_SCOPE = "openid teacher";

/**
 * The end-session URL at `endpoint` (the router's, or the fake router's) for the OAuth Client
 * `clientId`: it sends the browser back to `postLogoutRedirectUri` (router ADR 0114).
 */
export function endSessionUrl(endpoint: URL, clientId: string, postLogoutRedirectUri: string): string {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    client_id: clientId,
    post_logout_redirect_uri: postLogoutRedirectUri,
  }).toString();
  return url.toString();
}

export const KEY_PREFIX = "vcr_sk_";
export const INVALID_NOTICE = "無效的 API 金鑰";
export const UNAVAILABLE_NOTICE = "驗證服務暫時無法使用，請稍後再試";
export const NOT_A_STUDENT_NOTICE = "這是教師的個人金鑰，不能代表學生；請改用課堂金鑰";

const LOGGED_KEY_CHARS = 12;

/** The only part of a key that may reach a log. */
export function keyPrefix(key: string): string {
  return key.slice(0, LOGGED_KEY_CHARS);
}
