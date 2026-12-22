-- =====================================================================
-- M07 (UP) — Ulasan: syarat pembuatan, balasan pemilik, moderasi, laporan
-- Status: diterapkan otomatis (mode eksekusi otonom), lihat docs/decisions/0003-listing-booking-pembayaran.md.
-- Syarat: M05 (aktor, audit), M06 (status booking).
--
-- Jaminan dari database:
--   - Ulasan baru hanya untuk booking milik penulis yang sudah Completed dan masa sewanya lewat.
--   - Satu booking satu ulasan (UNIQUE booking_id sudah ada sejak dump asli).
--   - Isi ulasan, rating, dan penulisnya tidak bisa diubah setelah dikirim; yang bisa berubah hanya
--     balasan pemilik (sekali) dan status moderasi (oleh admin).
-- Data yang ada: 6 ulasan lama tetap tayang (status 'published'), tidak divalidasi ulang.
-- =====================================================================

ALTER TABLE customerreview
  ADD COLUMN review_status    varchar(20) NOT NULL DEFAULT 'published',
  ADD COLUMN owner_reply      text,
  ADD COLUMN owner_replied_at timestamptz,
  ADD COLUMN moderation_note  text,
  ADD COLUMN moderated_by     varchar(10),
  ADD COLUMN moderated_at     timestamptz;

ALTER TABLE customerreview
  ADD CONSTRAINT customerreview_status_chk CHECK (review_status IN ('published', 'hidden')),
  ADD CONSTRAINT customerreview_hidden_chk CHECK (review_status <> 'hidden' OR coalesce(length(btrim(moderation_note)), 0) >= 5),
  ADD CONSTRAINT customerreview_comment_len_chk CHECK (comment IS NULL OR length(comment) <= 2000),
  ADD CONSTRAINT customerreview_reply_len_chk   CHECK (owner_reply IS NULL OR length(btrim(owner_reply)) BETWEEN 2 AND 1000),
  ADD CONSTRAINT customerreview_reply_time_chk  CHECK ((owner_reply IS NULL) = (owner_replied_at IS NULL)),
  ADD CONSTRAINT customerreview_moderated_by_fk FOREIGN KEY (moderated_by)
    REFERENCES admin (admin_id) ON UPDATE CASCADE ON DELETE SET NULL;

CREATE INDEX customerreview_public_idx ON customerreview (b_house_id, created_at DESC)
  WHERE review_status = 'published' AND deleted_at IS NULL;

CREATE FUNCTION realkost_review_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b record;
BEGIN
  IF realkost_actor_type() = 'customer' AND realkost_actor_id() IS DISTINCT FROM NEW.cust_id THEN
    RAISE EXCEPTION 'Ulasan hanya bisa ditulis atas nama sendiri.' USING ERRCODE = 'P0001';
  ELSIF realkost_actor_type() NOT IN ('customer', 'system') THEN
    RAISE EXCEPTION 'Ulasan hanya bisa ditulis oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;

  SELECT bk.cust_id, bk.booking_status, bk.end_date, r.b_house_id INTO b
  FROM booking bk JOIN room r ON r.room_id = bk.room_id WHERE bk.booking_id = NEW.booking_id;
  IF NOT FOUND OR b.cust_id <> NEW.cust_id THEN
    RAISE EXCEPTION 'Booking ini bukan milikmu.' USING ERRCODE = 'P0001';
  END IF;
  IF b.booking_status <> 'Completed' OR b.end_date > current_date THEN
    RAISE EXCEPTION 'Ulasan bisa ditulis setelah masa sewa selesai.' USING ERRCODE = 'P0001';
  END IF;

  NEW.b_house_id       := b.b_house_id;
  NEW.review_date      := now();
  NEW.review_status    := 'published';
  NEW.owner_reply      := NULL;
  NEW.owner_replied_at := NULL;
  NEW.moderation_note  := NULL;
  NEW.moderated_by     := NULL;
  NEW.moderated_at     := NULL;
  RETURN NEW;
END
$$;

CREATE TRIGGER customerreview_before_insert BEFORE INSERT ON customerreview
  FOR EACH ROW EXECUTE FUNCTION realkost_review_before_insert();

CREATE FUNCTION realkost_review_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
  house_owner text;
BEGIN
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.cust_id IS DISTINCT FROM OLD.cust_id
     OR NEW.b_house_id IS DISTINCT FROM OLD.b_house_id OR NEW.rating IS DISTINCT FROM OLD.rating
     OR NEW.comment IS DISTINCT FROM OLD.comment OR NEW.review_date IS DISTINCT FROM OLD.review_date THEN
    RAISE EXCEPTION 'Isi ulasan tidak bisa diubah setelah dikirim.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.owner_reply IS DISTINCT FROM OLD.owner_reply THEN
    SELECT owner_id INTO house_owner FROM boardinghouse WHERE b_house_id = NEW.b_house_id;
    IF NOT (actor = 'owner' AND realkost_actor_id() = house_owner) THEN
      RAISE EXCEPTION 'Hanya pemilik kos yang bisa membalas ulasan.' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.owner_reply IS NOT NULL THEN
      RAISE EXCEPTION 'Ulasan ini sudah dibalas.' USING ERRCODE = 'P0001';
    END IF;
    NEW.owner_replied_at := now();
  END IF;

  IF NEW.review_status IS DISTINCT FROM OLD.review_status OR NEW.moderation_note IS DISTINCT FROM OLD.moderation_note THEN
    IF actor NOT IN ('admin', 'system') THEN
      RAISE EXCEPTION 'Hanya moderator yang bisa memoderasi ulasan.' USING ERRCODE = 'P0001';
    END IF;
    NEW.moderated_at := now();
    NEW.moderated_by := CASE WHEN actor = 'admin' THEN realkost_actor_id() END;
    IF NEW.review_status = 'published' THEN NEW.moderation_note := NULL; END IF;
    PERFORM realkost_audit('review.' || CASE NEW.review_status WHEN 'hidden' THEN 'hide' ELSE 'publish' END,
      'review', NEW.review_id, jsonb_build_object('note', NEW.moderation_note));
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER customerreview_before_update BEFORE UPDATE ON customerreview
  FOR EACH ROW EXECUTE FUNCTION realkost_review_before_update();

CREATE TABLE review_report (
  report_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id       varchar(50) NOT NULL,
  reporter_type   varchar(10) NOT NULL,
  reporter_id     varchar(10) NOT NULL,
  reason          varchar(20) NOT NULL,
  details         text,
  report_status   varchar(20) NOT NULL DEFAULT 'open',
  resolved_by     varchar(10),
  resolved_at     timestamptz,
  resolution_note text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_report_review_fk FOREIGN KEY (review_id)
    REFERENCES customerreview (review_id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT review_report_resolved_by_fk FOREIGN KEY (resolved_by)
    REFERENCES admin (admin_id) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT review_report_reporter_chk CHECK (reporter_type IN ('customer', 'owner')),
  CONSTRAINT review_report_reason_chk   CHECK (reason IN ('spam', 'offensive', 'false_info', 'private_data', 'other')),
  CONSTRAINT review_report_status_chk   CHECK (report_status IN ('open', 'resolved', 'dismissed')),
  CONSTRAINT review_report_details_chk  CHECK (details IS NULL OR length(details) <= 1000),
  CONSTRAINT review_report_resolution_chk CHECK ((report_status = 'open') = (resolved_at IS NULL)),
  CONSTRAINT review_report_once_uq UNIQUE (review_id, reporter_type, reporter_id)
);
CREATE INDEX review_report_open_idx ON review_report (created_at) WHERE report_status = 'open';

CREATE FUNCTION realkost_review_report_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF realkost_actor_type() <> NEW.reporter_type OR realkost_actor_id() IS DISTINCT FROM NEW.reporter_id THEN
      RAISE EXCEPTION 'Laporan hanya bisa dibuat atas nama sendiri.' USING ERRCODE = 'P0001';
    END IF;
    NEW.report_status := 'open';
    NEW.resolved_by := NULL; NEW.resolved_at := NULL; NEW.resolution_note := NULL;
    RETURN NEW;
  END IF;
  IF NEW.review_id IS DISTINCT FROM OLD.review_id OR NEW.reporter_type IS DISTINCT FROM OLD.reporter_type
     OR NEW.reporter_id IS DISTINCT FROM OLD.reporter_id OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.details IS DISTINCT FROM OLD.details OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Isi laporan tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.report_status IS DISTINCT FROM OLD.report_status THEN
    IF realkost_actor_type() NOT IN ('admin', 'system') OR OLD.report_status <> 'open' THEN
      RAISE EXCEPTION 'Laporan hanya bisa ditutup sekali oleh moderator.' USING ERRCODE = 'P0001';
    END IF;
    NEW.resolved_at := now();
    NEW.resolved_by := CASE WHEN realkost_actor_type() = 'admin' THEN realkost_actor_id() END;
    PERFORM realkost_audit('review_report.' || NEW.report_status, 'review_report', NEW.report_id::text,
      jsonb_build_object('review_id', NEW.review_id, 'note', NEW.resolution_note));
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER review_report_guard BEFORE INSERT OR UPDATE ON review_report
  FOR EACH ROW EXECUTE FUNCTION realkost_review_report_guard();
