/** Every error response body is `{ code, message }`. */

export type ErrorCode =
  | "UNAUTHORIZED"
  | "NOT_A_STUDENT"
  | "FORBIDDEN"
  | "CLASS_SESSION_ENDED"
  | "BOOKING_CLOSED"
  | "ROUTER_UNAVAILABLE"
  | "SLOT_TAKEN"
  | "INVALID_SLOT"
  | "NOT_OWNER"
  | "NOT_FOUND"
  | "LIMIT_REACHED"
  | "INVALID_POSTER"
  | "MISSING_CLUB"
  | "INVALID_CLUB"
  | "INVALID_REQUEST"
  | "CONFLICT"
  | "INTERNAL_ERROR";

/**
 * Throw from anywhere inside a `handle()`d route to answer with this error.
 * `headers` go on the error response, such as a Set-Cookie that clears a cookie.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** A 400 INVALID_REQUEST error with the reason as its message. */
export const invalidRequest = (message: string): ApiError => new ApiError(400, "INVALID_REQUEST", message);

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json({ code, message }, { status, headers });
}

/**
 * Wraps a route handler: `ApiError` → its `{ code, message }` response;
 * anything else → 500 INTERNAL_ERROR (details only in the server log).
 */
export function handle<A extends unknown[]>(
  fn: (req: Request, ...rest: A) => Promise<Response>,
): (req: Request, ...rest: A) => Promise<Response> {
  return async (req, ...rest) => {
    try {
      return await fn(req, ...rest);
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message, error.headers);
      console.error("[api] unhandled error", error);
      return errorResponse(500, "INTERNAL_ERROR", "伺服器發生錯誤，請稍後再試");
    }
  };
}
