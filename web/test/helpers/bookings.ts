import { expect } from "vitest";
import type { TestApp } from "./app";

/**
 * The fields that every test 預約 sends next to `slot_id`. When bookSlot gets a new
 * required field, put its default value here. A test can change it with `fields`.
 */
export const BOOKING_DEFAULTS: Record<string, unknown> = { club: "熱舞社" };

/**
 * Sends bookSlot (`POST /api/v1/bookings`) and returns the raw response.
 * `key` is the student's key; `undefined` sends no key. A `slotId` of
 * `undefined` sends no `slot_id`. `fields` adds or replaces body fields
 * (a field set to `undefined` is not sent). For a body that is not an
 * object, or not JSON, call `app.request` directly.
 */
export function postBooking(
  app: TestApp,
  key: string | undefined,
  slotId: unknown,
  fields: Record<string, unknown> = {},
): Promise<Response> {
  return app.request("POST", "/api/v1/bookings", {
    key,
    body: { ...BOOKING_DEFAULTS, slot_id: slotId, ...fields },
  });
}

/** Books `slotId` as the student with `key`, expects 201, and returns the 預約. */
export async function bookSlot(
  app: TestApp,
  key: string,
  slotId: string,
  fields: Record<string, unknown> = {},
): Promise<{ booking_id: string } & Record<string, unknown>> {
  const res = await postBooking(app, key, slotId, fields);
  expect(res.status).toBe(201);
  return res.json();
}
