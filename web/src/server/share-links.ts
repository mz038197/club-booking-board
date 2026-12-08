import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";
import { isoOf, type RowTime } from "./db/rows";
import type { RouterGateway } from "./router-gateway";
import { sessionCols, toSession, type Session, type SessionRow } from "./sessions";

/**
 * 學生分享連結 (ADR 0005): a long random token that opens the read-only 看板 of one
 * 堂課 without login. At most one live link per 堂課; only the token's SHA-256 and
 * the expiry are stored. Lifetime: SHARE_LINK_HOURS after it was made, and only while
 * the 堂課's 課堂 is 進行中 (ADR 0007).
 */

export const SHARE_LINK_HOURS = 12;

/** Shown for an unknown, replaced, closed or expired 分享連結, or one whose 課堂 is not 進行中. */
export const SHARE_LINK_GONE = "這個分享連結已失效，請向老師索取新的連結";

/** A link's lifetime, as ISO times. */
export type ShareLinkStatus = { createdAt: string; expiresAt: string };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Token shape: 32 random bytes as base64url (43 chars). */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Makes a new link for the 堂課, replacing (and so killing) any previous one. Returns
 * the token and whether a live link was replaced. Check and replace run in one
 * transaction holding the 堂課 row, so two teachers clicking at once log 產生 then 重新產生.
 */
export async function createShareLink(
  db: Db,
  sessionId: string,
  now: Date,
): Promise<{ token: string; replaced: boolean } & ShareLinkStatus> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SHARE_LINK_HOURS * 3600_000);
  const replaced = await db.transaction(async (tx) => {
    await tx.query("SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE", [sessionId]);
    const live = await shareLinkOf(tx, sessionId, now);
    await tx.query(
      `INSERT INTO share_links (session_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (session_id) DO UPDATE
         SET token_hash = EXCLUDED.token_hash, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at`,
      [sessionId, hashToken(token), now.toISOString(), expiresAt.toISOString()],
    );
    return live !== null;
  });
  return { token, replaced, createdAt: now.toISOString(), expiresAt: expiresAt.toISOString() };
}

/** The 堂課's live (unexpired) link, without its token; null when there is none. */
export async function shareLinkOf(db: Db, sessionId: string, now: Date): Promise<ShareLinkStatus | null> {
  const [row] = await db.query<{ created_at: RowTime; expires_at: RowTime }>(
    "SELECT created_at, expires_at FROM share_links WHERE session_id = $1 AND expires_at > $2",
    [sessionId, now.toISOString()],
  );
  return row ? { createdAt: isoOf(row.created_at), expiresAt: isoOf(row.expires_at) } : null;
}

/** Closes the 堂課's link (no-op when there is none). */
export async function closeShareLink(db: Db, sessionId: string): Promise<void> {
  await db.query("DELETE FROM share_links WHERE session_id = $1", [sessionId]);
}

/**
 * What a token opens (ADR 0005 addendum, ADR 0007): the 堂課 when the link is live and its
 * 課堂 is 進行中. `gone` for an unknown, malformed, replaced, closed or expired link, or a
 * 課堂 that is not 進行中. `unavailable` when the router cannot say: that is not 失效.
 */
export type ShareLinkOpening =
  | { ok: true; session: Session }
  | { ok: false; reason: "gone" | "unavailable" };

export async function openShareLink(
  db: Db,
  gateway: Pick<RouterGateway, "classSessionStatus">,
  token: string,
  now: Date,
): Promise<ShareLinkOpening> {
  const session = await sessionOfShareToken(db, token, now);
  if (!session) return { ok: false, reason: "gone" };
  const status = await gateway.classSessionStatus(session.classSessionId);
  if (!status.ok) return { ok: false, reason: "unavailable" };
  return status.status === "in_progress" ? { ok: true, session } : { ok: false, reason: "gone" };
}

/** The 堂課 a live token opens; null for unknown, malformed, replaced, closed or expired tokens. */
async function sessionOfShareToken(db: Db, token: string, now: Date): Promise<Session | null> {
  if (!TOKEN.test(token)) return null;
  const [row] = await db.query<SessionRow>(
    `SELECT ${sessionCols("s")}
       FROM share_links l JOIN sessions s ON s.id = l.session_id
      WHERE l.token_hash = $1 AND l.expires_at > $2`,
    [hashToken(token), now.toISOString()],
  );
  return row ? toSession(row) : null;
}
