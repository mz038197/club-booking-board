// Client-safe (no node imports): what pages and client components need to read a refused
// API answer. Route handlers use the same notice, so the words cannot drift apart.

/** 403 CLASS_SESSION_ENDED: the 堂課's 課堂 is no longer 進行中 (ADR 0007). */
export const CLASS_SESSION_ENDED_NOTICE = "課堂已結束";

/** Shown over the 堂課 of an 已結束 課堂: the teacher may look but not change anything (ADR 0008). */
export const CLASS_SESSION_READ_ONLY_NOTICE = "課堂已結束，只能檢視";

/** The `message` of a refused answer's JSON body, or `fallback` when the body has none. */
export async function answerMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return body?.message ?? fallback;
}
