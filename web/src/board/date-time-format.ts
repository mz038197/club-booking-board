/** The date and time formats of the API (browser-safe), shared by the pages and the server. */

/** YYYY-MM-DD; it does not check that the date exists (see isRealDate in server/slot-list.ts). */
export const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/** A 24-hour HH:MM, 00:00–23:59. */
export const TIME_FORMAT = /^([01]\d|2[0-3]):[0-5]\d$/;
