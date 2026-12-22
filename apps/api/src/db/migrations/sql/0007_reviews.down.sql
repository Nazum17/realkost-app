-- =====================================================================
-- M07 (DOWN) — membatalkan moderasi & balasan ulasan.
-- PERINGATAN: balasan pemilik, status moderasi, dan laporan ulasan ikut hilang.
-- Ulasan yang tersembunyi akan kembali terlihat. Ambil backup lebih dulu.
-- =====================================================================
DROP TABLE IF EXISTS review_report;
DROP FUNCTION IF EXISTS realkost_review_report_guard();
DROP TRIGGER IF EXISTS customerreview_before_update ON customerreview;
DROP TRIGGER IF EXISTS customerreview_before_insert ON customerreview;
DROP FUNCTION IF EXISTS realkost_review_before_update();
DROP FUNCTION IF EXISTS realkost_review_before_insert();
DROP INDEX IF EXISTS customerreview_public_idx;
ALTER TABLE customerreview
  DROP CONSTRAINT IF EXISTS customerreview_moderated_by_fk,
  DROP CONSTRAINT IF EXISTS customerreview_reply_time_chk,
  DROP CONSTRAINT IF EXISTS customerreview_reply_len_chk,
  DROP CONSTRAINT IF EXISTS customerreview_comment_len_chk,
  DROP CONSTRAINT IF EXISTS customerreview_hidden_chk,
  DROP CONSTRAINT IF EXISTS customerreview_status_chk,
  DROP COLUMN IF EXISTS moderated_at,
  DROP COLUMN IF EXISTS moderated_by,
  DROP COLUMN IF EXISTS moderation_note,
  DROP COLUMN IF EXISTS owner_replied_at,
  DROP COLUMN IF EXISTS owner_reply,
  DROP COLUMN IF EXISTS review_status;
