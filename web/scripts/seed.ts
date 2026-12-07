/**
 * npm run db:seed — demo data for one 課堂: its 堂課 with 可借格.
 * 課堂 789 of 班級 56 is the 課堂 of the fake gateway's student keys (FAKE_KEYS.studentA/B).
 * Override with SEED_CLASS_ID and SEED_CLASS_SESSION_ID. Running it again keeps the
 * 課堂's 堂課 and adds the 可借格 it lacks.
 */
import "./load-env";
import { dbFromEnv } from "../src/server/db";
import { migrate } from "../src/server/db/migrate";
import { FAKE_CLASS_ID, FAKE_CLASS_SESSION_ID } from "../src/server/router-gateway/fake";
import { addSlots, createSession, sessionOfClassSession, type SlotInput } from "../src/server/sessions";

const classId = Number(process.env.SEED_CLASS_ID ?? FAKE_CLASS_ID);
const classSessionId = Number(process.env.SEED_CLASS_SESSION_ID ?? FAKE_CLASS_SESSION_ID);
if (!Number.isInteger(classId)) throw new Error("SEED_CLASS_ID must be an integer.");
if (!Number.isInteger(classSessionId)) throw new Error("SEED_CLASS_SESSION_ID must be an integer.");

const dates = ["2026-12-09", "2026-12-10", "2026-12-16"];
const times: [string, string][] = [
  ["12:10", "13:00"],
  ["16:10", "17:00"],
];
const rooms = ["A101", "A102", "B201"];
const slots: SlotInput[] = dates.flatMap((date) =>
  times.flatMap(([start, end]) => rooms.map((room) => ({ date, start, end, room }))),
);

const db = await dbFromEnv(process.env);
try {
  await migrate(db);
  const session =
    (await sessionOfClassSession(db, classSessionId)) ??
    (await createSession(db, { classId, classSessionId, name: "示範堂課：社團教室預約" }));
  await addSlots(db, session.id, slots);
  console.log(
    `Class ${classId}, 課堂 ${classSessionId}: 堂課 ${session.id} 「${session.name}」 with ${slots.length} 可借格.`,
  );
} finally {
  await db.close();
}
