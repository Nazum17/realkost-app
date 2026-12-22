-- =====================================================================
-- M05 (UP) — Listing, kamar, foto, fasilitas, moderasi, audit log
-- Status: diterapkan otomatis (mode eksekusi otonom), lihat docs/decisions/0003-listing-booking-pembayaran.md.
-- Syarat: M01–M04. Dijalankan dalam satu transaksi oleh migrator.
--
-- Tujuan:
--   A. Status listing (draft → pending_review → approved/rejected, approved ↔ suspended)
--      dengan transisi yang dijaga database, termasuk siapa yang boleh melakukannya.
--   B. Audit log append-only untuk tindakan penting (moderasi, admin, status listing).
--   C. Kamar: minimum durasi sewa, kapasitas wajib, status terbatas, nomor kamar unik per kos.
--   D. Fasilitas umum per kos (house_facility), fasilitas kamar tetap di roomfacility.
--   E. Foto: urutan, kunci penyimpanan, thumbnail, ukuran.
--
-- Data yang ada: 5 kos lama ditandai 'approved' (sudah tampil publik sebelum migrasi ini).
-- Fasilitas umum yang tercatat per kamar disalin ke house_facility; baris aslinya dibiarkan.
--
-- Aktor: aplikasi menulis peran & ID pelaku ke setting transaksi
--   realkost.actor_type ('customer' | 'owner' | 'admin' | 'system') dan realkost.actor_id.
-- Trigger membaca setting itu untuk izin transisi dan audit log.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Pelaku (aktor) dari setting transaksi
-- ---------------------------------------------------------------------
CREATE FUNCTION realkost_actor_type() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('realkost.actor_type', true), ''), 'unknown')
$$;

CREATE FUNCTION realkost_actor_id() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('realkost.actor_id', true), '')
$$;

-- ---------------------------------------------------------------------
-- 1. Audit log (append-only)
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
  audit_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_type  varchar(10) NOT NULL,
  actor_id    varchar(10),
  action      varchar(60) NOT NULL,
  target_type varchar(30) NOT NULL,
  target_id   varchar(40),
  details     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_log_actor_type_chk CHECK (actor_type IN ('customer', 'owner', 'admin', 'system', 'unknown')),
  CONSTRAINT audit_log_action_chk     CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$')
);
CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id, created_at DESC);
CREATE INDEX audit_log_actor_idx  ON audit_log (actor_type, actor_id, created_at DESC);
CREATE INDEX audit_log_time_idx   ON audit_log (created_at DESC);

-- Riwayat tidak boleh diubah. Hapus hanya diizinkan bila transaksi menyalakan
-- realkost.allow_purge = 'on' (dipakai pembersihan data uji di realkost_dev).
-- Produksi: jalankan aplikasi dengan role tanpa hak DELETE/superuser (lihat docs/decisions/0003).
CREATE FUNCTION realkost_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('realkost.allow_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Tabel % hanya boleh ditambah, tidak boleh diubah atau dihapus.', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END
$$;

CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();
CREATE TRIGGER audit_log_block_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();

-- Menulis audit dari trigger lain.
CREATE FUNCTION realkost_audit(p_action text, p_target_type text, p_target_id text, p_details jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  t text := realkost_actor_type();
BEGIN
  INSERT INTO audit_log (actor_type, actor_id, action, target_type, target_id, details)
  VALUES (t, CASE WHEN t IN ('system', 'unknown') THEN NULL ELSE realkost_actor_id() END,
          p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb));
END
$$;

-- ---------------------------------------------------------------------
-- 2. Listing (boardinghouse)
-- ---------------------------------------------------------------------
ALTER TABLE boardinghouse
  ADD COLUMN listing_status  varchar(20) NOT NULL DEFAULT 'draft',
  ADD COLUMN rules           text,
  ADD COLUMN extra_info      text,
  ADD COLUMN submitted_at    timestamptz,
  ADD COLUMN reviewed_at     timestamptz,
  ADD COLUMN reviewed_by     varchar(10),
  ADD COLUMN moderation_note text;

-- Hanya 5 kos dari dump asli (ID 001–005) yang sudah tampil publik sebelum migrasi ini.
-- Listing lain (mis. dibuat lalu M05 di-rollback) tetap draft: tidak pernah tayang tanpa ditinjau.
UPDATE boardinghouse SET listing_status = 'approved', reviewed_at = created_at
WHERE b_house_id IN ('001', '002', '003', '004', '005') AND deleted_at IS NULL;

ALTER TABLE boardinghouse
  ADD CONSTRAINT boardinghouse_reviewed_by_fk FOREIGN KEY (reviewed_by)
    REFERENCES admin (admin_id) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD CONSTRAINT boardinghouse_status_chk CHECK
    (listing_status IN ('draft', 'pending_review', 'approved', 'rejected', 'suspended')),
  ADD CONSTRAINT boardinghouse_note_chk CHECK
    (listing_status NOT IN ('rejected', 'suspended') OR coalesce(length(btrim(moderation_note)), 0) >= 5),
  -- Selain draft, data inti wajib lengkap.
  ADD CONSTRAINT boardinghouse_complete_chk CHECK
    (listing_status = 'draft' OR (city IS NOT NULL AND district IS NOT NULL AND house_type IS NOT NULL
                                  AND description IS NOT NULL)),
  ADD CONSTRAINT boardinghouse_name_len_chk  CHECK (length(btrim(place_name)) BETWEEN 3 AND 100),
  ADD CONSTRAINT boardinghouse_addr_len_chk  CHECK (length(btrim(address)) BETWEEN 5 AND 200),
  ADD CONSTRAINT boardinghouse_desc_len_chk  CHECK (description IS NULL OR length(description) <= 5000),
  ADD CONSTRAINT boardinghouse_rules_len_chk CHECK (rules IS NULL OR length(rules) <= 3000),
  ADD CONSTRAINT boardinghouse_info_len_chk  CHECK (extra_info IS NULL OR length(extra_info) <= 3000);

CREATE INDEX boardinghouse_public_idx ON boardinghouse (city, district) WHERE listing_status = 'approved' AND deleted_at IS NULL;
CREATE INDEX boardinghouse_queue_idx  ON boardinghouse (submitted_at) WHERE listing_status = 'pending_review' AND deleted_at IS NULL;

-- Transisi status yang sah, dan siapa yang boleh melakukannya.
--   owner : draft → pending_review, rejected → pending_review, pending_review → draft (tarik kembali)
--   admin : pending_review → approved | rejected, approved → suspended, suspended → approved
--   otomatis: approved → pending_review bila isi listing diubah (lihat realkost_listing_before_update)
CREATE FUNCTION realkost_listing_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
  content_changed boolean :=
       NEW.place_name IS DISTINCT FROM OLD.place_name
    OR NEW.address    IS DISTINCT FROM OLD.address
    OR NEW.city       IS DISTINCT FROM OLD.city
    OR NEW.district   IS DISTINCT FROM OLD.district
    OR NEW.house_type IS DISTINCT FROM OLD.house_type
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.rules      IS DISTINCT FROM OLD.rules
    OR NEW.extra_info IS DISTINCT FROM OLD.extra_info;
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Pemilik listing tidak bisa dipindahkan.' USING ERRCODE = 'P0001';
  END IF;

  IF content_changed AND actor = 'admin' THEN
    RAISE EXCEPTION 'Moderator tidak boleh mengubah isi listing.' USING ERRCODE = 'P0001';
  END IF;

  -- Isi diubah saat sudah tayang/ditangguhkan: wajib ditinjau ulang (cegah ganti isi setelah disetujui).
  IF content_changed AND NEW.listing_status = OLD.listing_status THEN
    IF OLD.listing_status = 'approved' THEN
      NEW.listing_status := 'pending_review';
    ELSIF OLD.listing_status = 'suspended' THEN
      RAISE EXCEPTION 'Listing yang ditangguhkan tidak bisa diubah. Hubungi tim RealKost.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.listing_status IS DISTINCT FROM OLD.listing_status THEN
    IF NOT (
         (OLD.listing_status = 'draft'          AND NEW.listing_status = 'pending_review' AND actor IN ('owner', 'system'))
      OR (OLD.listing_status = 'rejected'       AND NEW.listing_status = 'pending_review' AND actor IN ('owner', 'system'))
      OR (OLD.listing_status = 'pending_review' AND NEW.listing_status = 'draft'          AND actor IN ('owner', 'system'))
      OR (OLD.listing_status = 'approved'       AND NEW.listing_status = 'pending_review'
          AND (content_changed OR current_setting('realkost.photo_change', true) = 'on'))
      OR (OLD.listing_status = 'pending_review' AND NEW.listing_status IN ('approved', 'rejected') AND actor IN ('admin', 'system'))
      OR (OLD.listing_status = 'approved'       AND NEW.listing_status = 'suspended'      AND actor IN ('admin', 'system'))
      OR (OLD.listing_status = 'suspended'      AND NEW.listing_status = 'approved'       AND actor IN ('admin', 'system'))
    ) THEN
      RAISE EXCEPTION 'Perubahan status listing % → % tidak diizinkan untuk %.',
        OLD.listing_status, NEW.listing_status, actor USING ERRCODE = 'P0001';
    END IF;

    IF NEW.listing_status = 'pending_review' THEN
      NEW.submitted_at := now();
      NEW.moderation_note := NULL;
    ELSIF NEW.listing_status IN ('approved', 'rejected', 'suspended') THEN
      NEW.reviewed_at := now();
      NEW.reviewed_by := CASE WHEN actor = 'admin' THEN realkost_actor_id() ELSE NULL END;
      IF NEW.listing_status = 'approved' THEN NEW.moderation_note := NULL; END IF;
    END IF;
  END IF;

  -- Hapus (soft delete) hanya oleh pemilik, dan hanya bila tidak ada booking yang masih berjalan.
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF EXISTS (SELECT 1 FROM room r JOIN booking b ON b.room_id = r.room_id
               WHERE r.b_house_id = NEW.b_house_id
                 AND b.booking_status IN ('Pending', 'AwaitingPayment', 'Confirmed', 'Active')) THEN
      RAISE EXCEPTION 'Listing masih punya booking yang berjalan.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER boardinghouse_before_update BEFORE UPDATE ON boardinghouse
  FOR EACH ROW EXECUTE FUNCTION realkost_listing_before_update();

-- Listing baru selalu mulai sebagai draft.
CREATE FUNCTION realkost_listing_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.listing_status <> 'draft' AND realkost_actor_type() <> 'system' THEN
    RAISE EXCEPTION 'Listing baru harus berstatus draft.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER boardinghouse_before_insert BEFORE INSERT ON boardinghouse
  FOR EACH ROW EXECUTE FUNCTION realkost_listing_before_insert();

CREATE FUNCTION realkost_listing_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM realkost_audit('listing.create', 'listing', NEW.b_house_id, jsonb_build_object('owner_id', NEW.owner_id));
  ELSIF NEW.listing_status IS DISTINCT FROM OLD.listing_status THEN
    PERFORM realkost_audit('listing.status_change', 'listing', NEW.b_house_id,
      jsonb_build_object('from', OLD.listing_status, 'to', NEW.listing_status, 'note', NEW.moderation_note));
  ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    PERFORM realkost_audit('listing.delete', 'listing', NEW.b_house_id, '{}'::jsonb);
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER boardinghouse_audit AFTER INSERT OR UPDATE ON boardinghouse
  FOR EACH ROW EXECUTE FUNCTION realkost_listing_audit();

-- ---------------------------------------------------------------------
-- 3. Kamar
-- ---------------------------------------------------------------------
ALTER TABLE room
  ADD COLUMN min_rent_months smallint NOT NULL DEFAULT 1,
  ADD COLUMN room_notes      text;

UPDATE room SET max_occupancy = 1 WHERE max_occupancy IS NULL;
ALTER TABLE room ALTER COLUMN max_occupancy SET NOT NULL;

ALTER TABLE room
  ADD CONSTRAINT room_status_chk      CHECK (room_status IN ('Available', 'Occupied', 'Unavailable')),
  ADD CONSTRAINT room_price_chk       CHECK (monthly_price > 0 AND monthly_price <= 100000000),
  ADD CONSTRAINT room_occupancy_chk   CHECK (max_occupancy BETWEEN 1 AND 10),
  ADD CONSTRAINT room_min_rent_chk    CHECK (min_rent_months BETWEEN 1 AND 24),
  ADD CONSTRAINT room_floor_chk       CHECK (room_floor IS NULL OR room_floor BETWEEN -5 AND 100),
  ADD CONSTRAINT room_notes_len_chk   CHECK (room_notes IS NULL OR length(room_notes) <= 1000),
  ADD CONSTRAINT room_number_len_chk  CHECK (room_number IS NULL OR length(btrim(room_number)) BETWEEN 1 AND 20);

CREATE UNIQUE INDEX room_number_per_house_uq ON room (b_house_id, lower(btrim(room_number)))
  WHERE deleted_at IS NULL AND room_number IS NOT NULL;

-- ---------------------------------------------------------------------
-- 4. Fasilitas
-- ---------------------------------------------------------------------
UPDATE facility SET facility_type = 'Room' WHERE facility_type IS NULL;
ALTER TABLE facility
  ALTER COLUMN facility_name SET NOT NULL,
  ALTER COLUMN facility_type SET NOT NULL;
CREATE UNIQUE INDEX facility_name_uq ON facility (lower(btrim(facility_name)));

-- Katalog tambahan yang umum di kos (data referensi, bukan data kos).
INSERT INTO facility (facility_name, facility_type) VALUES
  ('Kamar Mandi Luar', 'Room'),
  ('Kipas Angin', 'Room'),
  ('Jendela', 'Room'),
  ('Laundry', 'Public'),
  ('Akses 24 Jam', 'Public'),
  ('Ruang Tamu Bersama', 'Public'),
  ('Mushola', 'Public');

CREATE TABLE house_facility (
  b_house_id  varchar(10) NOT NULL,
  facility_id varchar(10) NOT NULL,
  PRIMARY KEY (b_house_id, facility_id),
  CONSTRAINT house_facility_house_fk FOREIGN KEY (b_house_id)
    REFERENCES boardinghouse (b_house_id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT house_facility_facility_fk FOREIGN KEY (facility_id)
    REFERENCES facility (facility_id) ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE INDEX house_facility_facility_idx ON house_facility (facility_id);

INSERT INTO house_facility (b_house_id, facility_id)
SELECT DISTINCT r.b_house_id, rf.facility_id
FROM roomfacility rf
JOIN room r ON r.room_id = rf.room_id
JOIN facility f ON f.facility_id = rf.facility_id
WHERE f.facility_type = 'Public';

-- Fasilitas umum hanya di house_facility, fasilitas kamar hanya di roomfacility (untuk data baru).
CREATE FUNCTION realkost_check_facility_type() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  expected text := CASE TG_TABLE_NAME WHEN 'house_facility' THEN 'Public' ELSE 'Room' END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM facility WHERE facility_id = NEW.facility_id AND facility_type = expected) THEN
    RAISE EXCEPTION 'Fasilitas % bukan fasilitas %.', NEW.facility_id,
      CASE expected WHEN 'Public' THEN 'umum' ELSE 'kamar' END USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER house_facility_type_chk BEFORE INSERT OR UPDATE ON house_facility
  FOR EACH ROW EXECUTE FUNCTION realkost_check_facility_type();
CREATE TRIGGER roomfacility_type_chk BEFORE INSERT ON roomfacility
  FOR EACH ROW EXECUTE FUNCTION realkost_check_facility_type();

-- ---------------------------------------------------------------------
-- 5. Foto
-- ---------------------------------------------------------------------
ALTER TABLE roomphoto
  ADD COLUMN sort_order  smallint NOT NULL DEFAULT 0,
  ADD COLUMN storage_key varchar(200),
  ADD COLUMN thumb_url   text,
  ADD COLUMN width       integer,
  ADD COLUMN height      integer;

UPDATE roomphoto p SET sort_order = x.n
FROM (SELECT photo_id, (row_number() OVER (PARTITION BY b_house_id ORDER BY photo_id) - 1) AS n FROM roomphoto) x
WHERE x.photo_id = p.photo_id;

ALTER TABLE roomphoto
  ADD CONSTRAINT roomphoto_sort_chk CHECK (sort_order BETWEEN 0 AND 99),
  ADD CONSTRAINT roomphoto_size_chk CHECK ((width IS NULL) = (height IS NULL) AND (width IS NULL OR (width > 0 AND height > 0)));
CREATE UNIQUE INDEX roomphoto_storage_key_uq ON roomphoto (storage_key) WHERE storage_key IS NOT NULL;

-- Maksimal 20 foto per listing; foto baru di listing yang sudah tayang memicu tinjauan ulang.
CREATE FUNCTION realkost_photo_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM roomphoto WHERE b_house_id = NEW.b_house_id AND deleted_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'Maksimal 20 foto per kos.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.room_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM room WHERE room_id = NEW.room_id AND b_house_id = NEW.b_house_id) THEN
    RAISE EXCEPTION 'Kamar foto bukan milik kos ini.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER roomphoto_before_insert BEFORE INSERT ON roomphoto
  FOR EACH ROW EXECUTE FUNCTION realkost_photo_before_insert();

-- Foto baru di listing yang sudah tayang = perubahan isi: listing kembali ditinjau.
CREATE FUNCTION realkost_photo_after_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('realkost.photo_change', 'on', true);
  UPDATE boardinghouse SET listing_status = 'pending_review'
  WHERE b_house_id = NEW.b_house_id AND listing_status = 'approved';
  PERFORM set_config('realkost.photo_change', '', true);
  RETURN NULL;
END
$$;

CREATE TRIGGER roomphoto_after_insert AFTER INSERT ON roomphoto
  FOR EACH ROW EXECUTE FUNCTION realkost_photo_after_insert();
