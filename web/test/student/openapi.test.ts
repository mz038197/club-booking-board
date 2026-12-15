import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Validator } from "@seriousme/openapi-schema-validator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiCallsOf } from "@/server/call-log";
import { FAKE_KEYS } from "@/server/router-gateway/fake";
import { addSlots, createSession, setBookingRules } from "@/server/sessions";
import { setupTestApp, type TestApp } from "../helpers/app";
import { postBooking } from "../helpers/bookings";

type Json = Record<string, unknown>;
type Operation = {
  operationId: string;
  summary?: string;
  description?: string;
  parameters?: { name: string; in: string; description?: string }[];
  requestBody?: { content: { "application/json": { example?: unknown } } };
  responses: Record<string, unknown>;
};
type Doc = {
  openapi: string;
  servers: { url: string }[];
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Json>; securitySchemes: Record<string, Json> };
  security: Record<string, unknown[]>[];
};

let app: TestApp;

beforeEach(async () => {
  app = await setupTestApp();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

async function fetchDoc(path = "/api/v1/openapi.json"): Promise<Doc> {
  const res = await app.request("GET", path);
  expect(res.status).toBe(200);
  return (await res.json()) as Doc;
}

const operations = (doc: Doc) =>
  Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, op]) => ({ path, method: method.toUpperCase(), op })),
  );

/** Every `route.ts` under src/app/api/v1 except the OpenAPI document itself, as "METHOD /path". */
async function studentRouteFiles(): Promise<string[]> {
  const root = fileURLToPath(new URL("../../src/app/api/v1", import.meta.url));
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("route.ts"));
  const found: string[] = [];
  for (const file of files) {
    const dir = relative(root, join(root, file, "..")).split(sep).join("/");
    if (dir === "openapi.json") continue;
    const path = "/" + dir.replace(/\[(\w+)\]/g, "{$1}");
    const mod = (await import(/* @vite-ignore */ join(root, file))) as Record<string, unknown>;
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      if (typeof mod[method] === "function") found.push(`${method} ${path}`);
    }
  }
  return found.sort();
}

describe("GET /api/v1/openapi.json — 學生專用 OpenAPI", () => {
  it("is a valid OpenAPI 3.0 document", async () => {
    const doc = await fetchDoc();

    expect(doc.openapi).toMatch(/^3\.0\.\d+$/);
    const result = await new Validator().validate(doc as never);
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("points servers[0] at PUBLIC_BASE_URL + /api/v1", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://club-booking.example.com/");

    const doc = await fetchDoc();

    expect(doc.servers[0].url).toBe("https://club-booking.example.com/api/v1");
  });

  it("falls back to the request's origin when PUBLIC_BASE_URL is not set", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");

    const doc = await fetchDoc("https://preview-123.example.app/api/v1/openapi.json");

    expect(doc.servers[0].url).toBe("https://preview-123.example.app/api/v1");
  });

  it("uses Vercel's production domain when PUBLIC_BASE_URL is not set", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "club-booking.vercel.app");

    const doc = await fetchDoc();

    expect(doc.servers[0].url).toBe("https://club-booking.vercel.app/api/v1");
  });

  it("has exactly the student endpoints, with short-verb operationIds", async () => {
    const doc = await fetchDoc();

    expect(
      operations(doc)
        .map(({ path, method, op }) => `${method} ${path} ${op.operationId}`)
        .sort(),
    ).toEqual([
      "DELETE /bookings/{id} cancelBooking",
      "GET /bookings listMyBookings",
      "GET /president-calendar getPresidentCalendar",
      "GET /slots listSlots",
      "POST /bookings bookSlot",
      "POST /bookings/{id}/poster writePoster",
    ]);
    expect(
      operations(doc)
        .map(({ path, method }) => `${method} ${path}`)
        .sort(),
    ).toEqual(await studentRouteFiles());
  });

  it("names each operation the way the API 呼叫紀錄 does (operationId = 動作), using its own examples", async () => {
    const doc = await fetchDoc();
    const session = await createSession(app.db, { classId: 56, classSessionId: 789, name: "12/09" });
    // studentA books twice (setup + bookSlot's example), so allow 2 per student.
    await setBookingRules(app.db, session.id, { perStudentLimit: 2 });
    await addSlots(app.db, session.id, [
      { date: "2026-12-09", start: "13:00", end: "14:00", room: "A101" },
      { date: "2026-12-09", start: "13:00", end: "14:00", room: "A102" },
    ]);
    const other = await postBooking(app, FAKE_KEYS.studentA, "2026-12-09_13:00-14:00_A102");
    const bookingId = ((await other.json()) as { booking_id: string }).booking_id;

    // cancelBooking last: the operations before it (writePoster) need the 預約 to still exist.
    const ordered = operations(doc).sort((a, b) => Number(a.method === "DELETE") - Number(b.method === "DELETE"));
    for (const { path, method, op } of ordered) {
      const example = op.requestBody?.content["application/json"].example;
      const res = await app.request(method, "/api/v1" + path.replace("{id}", bookingId), {
        key: FAKE_KEYS.studentA,
        ...(example === undefined ? {} : { body: example }),
      });
      expect(res.status, `${method} ${path}`).toBeLessThan(300);
      const calls = await apiCallsOf(app.db, session.id);
      expect(calls.at(-1)?.action, `${method} ${path}`).toBe(op.operationId);
    }
  });

  it("tells the Agent that writePoster takes 日期、時段、教室 from the 預約 and is blocked by 暫停", async () => {
    const doc = await fetchDoc();

    const op = doc.paths["/bookings/{id}/poster"].post;
    expect(op.description).toMatch(/日期、時段、教室/);
    expect(op.description).toContain("暫停");
    expect(JSON.stringify(doc)).not.toMatch(/poster\/copy|PosterCopy|slogan/);
  });

  it("tells the Agent the 海報合格規則 before it writes: 字數, 禁用字, and the 400 INVALID_POSTER answer", async () => {
    const doc = await fetchDoc();

    const op = doc.paths["/bookings/{id}/poster"].post;
    expect(op.description).toMatch(/20.*500 字/);
    expect(op.description).toContain("保證錄取");
    expect(op.description).toContain("INVALID_POSTER");
    expect(JSON.stringify(op.responses["400"])).toContain("INVALID_POSTER");
  });

  it("warns the Agent that a composite emoji may count as several 字 (字數 is Unicode characters)", async () => {
    const doc = await fetchDoc();

    const op = doc.paths["/bookings/{id}/poster"].post;
    expect(op.description).toContain("Unicode");
    expect(op.description).toMatch(/組合.*emoji.*多個字/);
    expect(op.description).not.toMatch(/emoji 都各算 1 字/);
  });

  it("describes the 社長行事曆 as data only: getPresidentCalendar, PresidentCalendar and PresidentBusy, version 2.1.0", async () => {
    const doc = (await fetchDoc()) as Doc & { info: { version: string; description: string } };

    expect(doc.info.version).toBe("2.1.0");
    expect(doc.info.description).toContain("社長行事曆");
    const op = doc.paths["/president-calendar"].get;
    expect(op.operationId).toBe("getPresidentCalendar");
    expect(JSON.stringify(op.responses["200"])).toContain("#/components/schemas/PresidentCalendar");
    expect(doc.components.schemas.PresidentCalendar).toMatchObject({ required: ["session", "busy"] });
    expect(doc.components.schemas.PresidentBusy).toMatchObject({
      required: ["id", "date", "all_day", "start", "end", "name"],
    });
    expect(JSON.stringify(doc.components.schemas.PresidentBusy)).toContain("整天");
  });

  it("describes the optional from and to of getPresidentCalendar, and its 400 INVALID_REQUEST", async () => {
    const op = (await fetchDoc()).paths["/president-calendar"].get;
    const params = (op.parameters ?? []) as { name: string; in: string; required?: boolean; schema: Json }[];

    expect(params.map((p) => [p.name, p.in, p.required ?? false])).toEqual([
      ["from", "query", false],
      ["to", "query", false],
    ]);
    for (const p of op.parameters ?? []) {
      expect(p.description).toContain("YYYY-MM-DD");
      expect(p.description).toContain("包含");
    }
    for (const p of params) expect(p.schema).toMatchObject({ type: "string", format: "date" });
    const bad = JSON.stringify(op.responses["400"]);
    expect(bad).toContain("INVALID_REQUEST");
    expect(bad).toContain("不存在");
    expect(bad).toMatch(/from.*晚於.*to/);
  });

  it("tells the Agent that bookSlot needs a 社團名稱: required club, its example, and the 400 MISSING_CLUB / INVALID_CLUB", async () => {
    const doc = await fetchDoc();

    const request = doc.components.schemas.BookSlotRequest as {
      required: string[];
      properties: Record<string, { type: string; description: string; example?: unknown }>;
    };
    expect(request.required).toEqual(["slot_id", "club"]);
    expect(request.properties.club).toMatchObject({ type: "string", example: "熱舞社" });
    expect(request.properties.club.description).toContain("社團名稱");
    expect(request.properties.club.description).toContain("必填");
    expect(request.properties.club.description).toContain("20 字");
    expect(request.properties.club.description).toContain("熱舞社");
    const op = doc.paths["/bookings"].post;
    expect(op.requestBody?.content["application/json"].example).toEqual({
      slot_id: "2026-12-09_13:00-14:00_A101",
      club: "熱舞社",
    });
    const bad = JSON.stringify(op.responses["400"]);
    expect(bad).toContain("MISSING_CLUB");
    expect(bad).toContain("INVALID_CLUB");
  });

  it("returns the 社團名稱 on every Booking, null for an old 預約", async () => {
    const booking = (await fetchDoc()).components.schemas.Booking as {
      required: string[];
      properties: Record<string, { type: string; nullable?: boolean; description: string }>;
    };

    expect(booking.required).toContain("club");
    expect(booking.properties.club).toMatchObject({ type: "string", nullable: true });
    expect(booking.properties.club.description).toContain("社團名稱");
  });

  it("gives each Slot an optional club: the 社團名稱 of the 可借格, only when booked", async () => {
    const schema = (await fetchDoc()).components.schemas.Slot as {
      required: string[];
      properties: Record<string, { type: string; description: string }>;
    };

    expect(schema.required).not.toContain("club");
    expect(schema.properties.club).toEqual({ type: "string", description: "這格的社團名稱（只有 booked 時才可能有）" });
  });

  it("declares Bearer auth for every operation", async () => {
    const doc = await fetchDoc();

    const schemes = Object.values(doc.components.securitySchemes);
    expect(schemes).toEqual([expect.objectContaining({ type: "http", scheme: "bearer" })]);
    const name = Object.keys(doc.components.securitySchemes)[0];
    expect(doc.security).toEqual([{ [name]: [] }]);
  });

  it("lists every student error code", async () => {
    const doc = await fetchDoc();

    expect((doc.components.schemas.Error as { properties: { code: { enum: string[] } } }).properties.code.enum.sort()).toEqual(
      [
        "UNAUTHORIZED",
        "NOT_A_STUDENT",
        "BOOKING_CLOSED",
        "ROUTER_UNAVAILABLE",
        "SLOT_TAKEN",
        "INVALID_SLOT",
        "NOT_OWNER",
        "NOT_FOUND",
        "LIMIT_REACHED",
        "INVALID_POSTER",
        "MISSING_CLUB",
        "INVALID_CLUB",
        "INVALID_REQUEST",
        "INTERNAL_ERROR",
      ].sort(),
    );
  });

  it("explains BOOKING_CLOSED by 沒有堂課 and 暫停 only, never a time of day", async () => {
    const text = JSON.stringify(await fetchDoc());

    expect(text).toContain("暫停");
    expect(text).not.toMatch(/開放時間|時間窗|可預約時間/);
  });

  it("describes every operation, parameter and field in Chinese", async () => {
    const doc = await fetchDoc();
    const han = /\p{Script=Han}/u;
    const missing: string[] = [];

    for (const { path, method, op } of operations(doc)) {
      if (!han.test(`${op.summary ?? ""}${op.description ?? ""}`)) missing.push(`${method} ${path}`);
      for (const p of op.parameters ?? []) if (!han.test(p.description ?? "")) missing.push(`${method} ${path} ${p.name}`);
    }
    for (const [name, schema] of Object.entries(doc.components.schemas)) {
      if (!han.test(String(schema.description ?? ""))) missing.push(name);
      const props = (schema.properties ?? {}) as Record<string, { description?: string }>;
      for (const [prop, s] of Object.entries(props)) if (!han.test(s.description ?? "")) missing.push(`${name}.${prop}`);
    }
    expect(missing).toEqual([]);
  });
});
