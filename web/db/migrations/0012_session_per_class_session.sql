-- ADR 0007 (VC-79): 堂課 belongs to a router 課堂 (Class Session), at most one per 課堂.
-- 班級目前堂課 is gone. The old 堂課 hung under a 班級 and cannot be matched to a 課堂,
-- so they are dropped with all their data (no move, see ADR 0007 Consequences).
--
-- bookings has no ON DELETE CASCADE from slots/sessions, so delete it first (posters go
-- with it). Deleting sessions then cascades to slots, slot_holds, session_students,
-- api_calls, admin_actions and share_links. students (router id → 顯示名稱) stay.
DELETE FROM bookings;
DELETE FROM sessions;

DROP TABLE class_current_sessions;

-- class_id stays: it is the 班級 of the 課堂 (access checks, 複製堂課 from an earlier 課堂).
ALTER TABLE sessions
  ADD COLUMN class_session_id integer NOT NULL,
  ADD CONSTRAINT sessions_class_session_id_key UNIQUE (class_session_id);

DROP INDEX sessions_class_id_idx;
CREATE INDEX sessions_class_id_idx ON sessions (class_id, class_session_id);
