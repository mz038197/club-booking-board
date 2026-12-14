import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/server/db";
import { MIGRATIONS_DIR, migrate } from "@/server/db/migrate";
import { pgliteDb } from "@/server/db/pglite";
import { createPostgresTestDb, postgresTestUrl } from "../helpers/postgres-test-db";

/**
 * 0012 (ADR 0007, VC-79): the old 堂課 hung under a 班級 are dropped with all their data,
 * 班級目前堂課 is gone, and a 堂課 is keyed by its 課堂 (at most one per 課堂).
 * Runs on PGlite always, and on real Postgres when TEST_DATABASE_URL is set.
 */
const TARGET = "0012_session_per_class_session.sql";

let before: string;
beforeAll(() => {
  before = mkdtempSync(path.join(tmpdir(), "cbb-migrations-"));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f < TARGET)) {
    cpSync(path.join(MIGRATIONS_DIR, file), path.join(before, file));
  }
});
afterAll(() => rmSync(before, { recursive: true, force: true }));

/** A production-like database before 0012: one old 堂課 with every kind of data. */
async function seedOldSchema(db: Db): Promise<void> {
  await migrate(db, before);
  const [{ id }] = await db.query<{ id: string }>(
    `INSERT INTO sessions (class_id, name) VALUES (56, '舊堂課') RETURNING id`,
  );
  await db.query(`INSERT INTO class_current_sessions (class_id, session_id) VALUES (56, $1)`, [id]);
  await db.query(
    `INSERT INTO slots (session_id, slot_id, date, start_time, end_time, room)
     VALUES ($1, '2026-12-09_13:00-14:00_A101', '2026-12-09', '13:00', '14:00', 'A101'),
            ($1, '2026-12-09_13:00-14:00_A102', '2026-12-09', '13:00', '14:00', 'A102')`,
    [id],
  );
  await db.query(`INSERT INTO students (student_id, display_name) VALUES (1234, '07王小明')`);
  const [booking] = await db.query<{ id: string }>(
    `INSERT INTO bookings (session_id, slot_id, student_id) VALUES ($1, '2026-12-09_13:00-14:00_A101', 1234)
     RETURNING id`,
    [id],
  );
  await db.query(`INSERT INTO posters (booking_id, title, body) VALUES ($1, '熱舞社', '來跳舞')`, [booking.id]);
  await db.query(
    `INSERT INTO slot_holds (session_id, slot_id, name, created_at) VALUES ($1, '2026-12-09_13:00-14:00_A102', '保留', now())`,
    [id],
  );
  await db.query(
    `INSERT INTO session_students (session_id, student_id, first_call_at) VALUES ($1, 1234, now())`,
    [id],
  );
  await db.query(
    `INSERT INTO api_calls (session_id, at, student_id, action, http_status) VALUES ($1, now(), 1234, 'listSlots', 200)`,
    [id],
  );
  await db.query(
    `INSERT INTO admin_actions (session_id, at, teacher_id, teacher_name, action, message)
     VALUES ($1, now(), 42, '林老師', 'createSession', 'x')`,
    [id],
  );
  await db.query(
    `INSERT INTO share_links (session_id, token_hash, created_at, expires_at) VALUES ($1, 'h', now(), now())`,
    [id],
  );
}

const backends: [string, () => Promise<Db>, boolean][] = [
  ["PGlite", async () => pgliteDb(new PGlite()), true],
  ["real Postgres", () => createPostgresTestDb(postgresTestUrl()!, { migrated: false }), !!postgresTestUrl()],
];

describe.each(backends)("migration 0012 on %s", (_, open, enabled) => {
  it.runIf(enabled)("drops the old 堂課 and their data, keeps 學生, and keys 堂課 by 課堂", async () => {
    const db = await open();
    try {
      await seedOldSchema(db);

      // 0012 runs first; later migrations (0013 onwards) follow it.
      expect((await migrate(db))[0]).toBe(TARGET);

      for (const table of [
        "sessions",
        "slots",
        "bookings",
        "posters",
        "slot_holds",
        "session_students",
        "api_calls",
        "admin_actions",
        "share_links",
      ]) {
        const [{ n }] = await db.query<{ n: number | string }>(`SELECT count(*) AS n FROM ${table}`);
        expect([table, Number(n)]).toEqual([table, 0]);
      }
      expect(await db.query(`SELECT student_id FROM students`)).toEqual([{ student_id: 1234 }]);
      expect(await db.query(`SELECT to_regclass('class_current_sessions') AS t`)).toEqual([{ t: null }]);

      await db.query(`INSERT INTO sessions (class_id, class_session_id, name) VALUES (56, 789, '第 5 堂')`);
      await expect(
        db.query(`INSERT INTO sessions (class_id, class_session_id, name) VALUES (56, 789, '又一個')`),
      ).rejects.toThrow();
      await expect(db.query(`INSERT INTO sessions (class_id, name) VALUES (56, '沒有課堂')`)).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});
