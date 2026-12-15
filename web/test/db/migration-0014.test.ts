import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookingsOf } from "@/server/bookings";
import type { Db } from "@/server/db";
import { MIGRATIONS_DIR, migrate } from "@/server/db/migrate";
import { pgliteDb } from "@/server/db/pglite";
import { boardOf } from "@/server/sessions";
import { createPostgresTestDb, postgresTestUrl } from "../helpers/postgres-test-db";

/**
 * 0014 (VC-291): a 預約 gets a 社團名稱 column `club`. 預約 made before it keep NULL;
 * the CHECK allows NULL or 1 to 20 字. Runs on PGlite always, and on real Postgres when
 * TEST_DATABASE_URL is set.
 */
const TARGET = "0014_booking_club.sql";
const A101 = "2026-12-09_13:00-14:00_A101";

let before: string;
beforeAll(() => {
  before = mkdtempSync(path.join(tmpdir(), "cbb-migrations-"));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f < TARGET)) {
    cpSync(path.join(MIGRATIONS_DIR, file), path.join(before, file));
  }
});
afterAll(() => rmSync(before, { recursive: true, force: true }));

/** A production-like database before 0014: one 堂課 with one 預約. Returns the 堂課 id. */
async function seedOldSchema(db: Db): Promise<string> {
  await migrate(db, before);
  const [{ id }] = await db.query<{ id: string }>(
    `INSERT INTO sessions (class_id, class_session_id, name) VALUES (56, 789, '12/09') RETURNING id`,
  );
  await db.query(
    `INSERT INTO slots (session_id, slot_id, date, start_time, end_time, room)
     VALUES ($1, $2, '2026-12-09', '13:00', '14:00', 'A101')`,
    [id, A101],
  );
  await db.query(`INSERT INTO students (student_id, display_name) VALUES (1234, '07王小明')`);
  await db.query(`INSERT INTO bookings (session_id, slot_id, student_id) VALUES ($1, $2, 1234)`, [id, A101]);
  return id;
}

const setClub = (db: Db, club: string) => db.query(`UPDATE bookings SET club = $1`, [club]);

const backends: [string, () => Promise<Db>, boolean][] = [
  ["PGlite", async () => pgliteDb(new PGlite()), true],
  ["real Postgres", () => createPostgresTestDb(postgresTestUrl()!, { migrated: false }), !!postgresTestUrl()],
];

describe.each(backends)("migration 0014 on %s", (_, open, enabled) => {
  it.runIf(enabled)("keeps old 預約 with a NULL 社團名稱, and the board still shows them", async () => {
    const db = await open();
    try {
      const sessionId = await seedOldSchema(db);

      expect((await migrate(db))[0]).toBe(TARGET);

      expect((await bookingsOf(db, sessionId, 1234)).map((b) => b.club)).toEqual([null]);
      expect(await boardOf(db, sessionId)).toEqual([
        expect.objectContaining({ slot_id: A101, status: "booked", booked_by: "07王小明" }),
      ]);
    } finally {
      await db.close();
    }
  });

  it.runIf(enabled)("allows a 社團名稱 of 1 to 20 字 and refuses an empty one or one over 20 字", async () => {
    const db = await open();
    try {
      await seedOldSchema(db);
      await migrate(db);

      await setClub(db, "熱");
      await setClub(db, "一二三四五六七八九十一二三四五六七八🎸🎤");
      await expect(setClub(db, "")).rejects.toThrow();
      await expect(setClub(db, "一二三四五六七八九十一二三四五六七八九十一")).rejects.toThrow();
      expect(await db.query(`SELECT club FROM bookings`)).toEqual([{ club: "一二三四五六七八九十一二三四五六七八🎸🎤" }]);
    } finally {
      await db.close();
    }
  });
});
