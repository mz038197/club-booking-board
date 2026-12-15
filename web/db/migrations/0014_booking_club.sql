-- VC-291 (VC-288): 社團名稱 on a 預約. Every new 預約 has one (book_slot requires it);
-- 預約 made before this migration keep NULL. Same length rule as the 教師保留 name:
-- 1 to 20 字 (char_length counts Unicode code points).
ALTER TABLE bookings
  ADD COLUMN club text CHECK (club IS NULL OR (club <> '' AND char_length(club) <= 20));
