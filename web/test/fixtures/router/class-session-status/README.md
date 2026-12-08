Copied from the router repo `docs/contracts/class-session-status/` (vans_coding_router, ADR 0102,
ADR 0104; "in progress" is the one rule of router ADR 0101).

Request: `POST {ROUTER_URL}/internal/class-session-status`
  headers `Authorization: Bearer <Service Credential>`, `Content-Type: application/json`
  body `{"class_session_id": 301}`

200 answers carry `in_progress` and `status`: `in-progress.json` (`status: "in_progress"`;
`class_id` is its Class), `upcoming.json` (`status: "upcoming"`, 未開始; no `class_id`) and
`ended.json` (`status: "ended"`: ended, its Class ended, or no such Class Session; no `class_id`).
Anything else (`unauthorized.json` 401, `bad-request.json` 400, other non-200, unreadable body,
a missing or unknown `status`, timeout over 3 s) → unavailable. When the router contract changes,
re-copy these files.
