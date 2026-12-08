Copied from the router repo `docs/contracts/teacher-classes/` (vans_coding_router, ADR 0094 class lookup;
ADR 0101 and 0103 list only the Classes in progress; ADR 0104 lists every Class Session with its status).

Request: `POST {ROUTER_URL}/internal/teacher-classes`
  headers `Authorization: Bearer <Service Credential>`, `Content-Type: application/json`
  body `{"user_id": 42}`

200 answers: `accepted.json` (the 進行中 Classes the user may manage; `is_admin: true` = every
進行中 Class) and `refused.json` (unknown user or not a teacher/admin: treated as no Classes).
Each Class has `class_sessions`: all its Class Sessions, ordered by `session_at`, maybe `[]`. Each
has `id`, `name`, `session_at` (ISO 8601) and `status` (`upcoming`, `in_progress` or `ended`). A
Class Session `id` is the Key Check's `class_session_id`. A Class Session with a missing field or
another `status` makes the whole answer unreadable.
Anything else (`unauthorized.json` 401, `bad-request.json` 400, other non-200, unreadable body,
timeout over 3 s) → unavailable. When the router contract changes, re-copy these files.
