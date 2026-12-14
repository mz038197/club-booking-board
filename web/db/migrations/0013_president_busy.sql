-- VC-241 (ADR 0009): 社長有事, the entries of a 堂課's 社長行事曆. Simulated data the
-- teacher sets; no link to 可借格 or 教室. start_time/end_time both NULL = 整天.
-- It goes away with its 堂課 and survives 重置堂課.
CREATE TABLE president_busy (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  date       text NOT NULL CHECK (date ~ '^\d{4}-\d{2}-\d{2}$'),
  start_time text CHECK (start_time ~ '^\d{2}:\d{2}$'),
  end_time   text CHECK (end_time ~ '^\d{2}:\d{2}$'),
  name       text NOT NULL CHECK (name <> '' AND char_length(name) <= 20),
  created_at timestamptz NOT NULL,
  CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CHECK (start_time IS NULL OR start_time < end_time)
);
CREATE INDEX president_busy_session_date_idx ON president_busy (session_id, date);

-- Same as every other table (0008): RLS on, no policies, so Supabase's REST path is closed.
ALTER TABLE president_busy ENABLE ROW LEVEL SECURITY;
