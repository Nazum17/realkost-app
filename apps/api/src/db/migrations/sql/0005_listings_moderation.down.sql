-- =====================================================================
-- M05 (DOWN) — membatalkan listing/moderasi/audit.
-- PERINGATAN: data yang hanya ada di kolom/tabel baru ikut hilang
--   (status listing, aturan kos, catatan moderasi, audit log, fasilitas umum per kos,
--    urutan/ukuran foto). Ambil backup sebelum menjalankan rollback di database berisi data nyata.
-- Listing yang dibuat setelah M05 TIDAK dihapus; foto upload tetap tercatat di roomphoto.
-- =====================================================================

DROP TRIGGER IF EXISTS roomphoto_after_insert ON roomphoto;
DROP TRIGGER IF EXISTS roomphoto_before_insert ON roomphoto;
DROP FUNCTION IF EXISTS realkost_photo_after_insert();
DROP FUNCTION IF EXISTS realkost_photo_before_insert();
DROP INDEX IF EXISTS roomphoto_storage_key_uq;
ALTER TABLE roomphoto
  DROP CONSTRAINT IF EXISTS roomphoto_size_chk,
  DROP CONSTRAINT IF EXISTS roomphoto_sort_chk,
  DROP COLUMN IF EXISTS height,
  DROP COLUMN IF EXISTS width,
  DROP COLUMN IF EXISTS thumb_url,
  DROP COLUMN IF EXISTS storage_key,
  DROP COLUMN IF EXISTS sort_order;

DROP TRIGGER IF EXISTS roomfacility_type_chk ON roomfacility;
DROP TABLE IF EXISTS house_facility;
DROP FUNCTION IF EXISTS realkost_check_facility_type();
-- Katalog tambahan dihapus hanya bila belum dipakai kamar mana pun.
DELETE FROM facility f
WHERE f.facility_name IN ('Kamar Mandi Luar', 'Kipas Angin', 'Jendela', 'Laundry', 'Akses 24 Jam', 'Ruang Tamu Bersama', 'Mushola')
  AND NOT EXISTS (SELECT 1 FROM roomfacility rf WHERE rf.facility_id = f.facility_id);
DROP INDEX IF EXISTS facility_name_uq;
ALTER TABLE facility
  ALTER COLUMN facility_name DROP NOT NULL,
  ALTER COLUMN facility_type DROP NOT NULL;

DROP INDEX IF EXISTS room_number_per_house_uq;
ALTER TABLE room
  DROP CONSTRAINT IF EXISTS room_number_len_chk,
  DROP CONSTRAINT IF EXISTS room_notes_len_chk,
  DROP CONSTRAINT IF EXISTS room_floor_chk,
  DROP CONSTRAINT IF EXISTS room_min_rent_chk,
  DROP CONSTRAINT IF EXISTS room_occupancy_chk,
  DROP CONSTRAINT IF EXISTS room_price_chk,
  DROP CONSTRAINT IF EXISTS room_status_chk,
  ALTER COLUMN max_occupancy DROP NOT NULL,
  DROP COLUMN IF EXISTS room_notes,
  DROP COLUMN IF EXISTS min_rent_months;

DROP TRIGGER IF EXISTS boardinghouse_audit ON boardinghouse;
DROP TRIGGER IF EXISTS boardinghouse_before_insert ON boardinghouse;
DROP TRIGGER IF EXISTS boardinghouse_before_update ON boardinghouse;
DROP FUNCTION IF EXISTS realkost_listing_audit();
DROP FUNCTION IF EXISTS realkost_listing_before_insert();
DROP FUNCTION IF EXISTS realkost_listing_before_update();
DROP INDEX IF EXISTS boardinghouse_queue_idx;
DROP INDEX IF EXISTS boardinghouse_public_idx;
ALTER TABLE boardinghouse
  DROP CONSTRAINT IF EXISTS boardinghouse_info_len_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_rules_len_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_desc_len_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_addr_len_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_name_len_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_complete_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_note_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_status_chk,
  DROP CONSTRAINT IF EXISTS boardinghouse_reviewed_by_fk,
  DROP COLUMN IF EXISTS moderation_note,
  DROP COLUMN IF EXISTS reviewed_by,
  DROP COLUMN IF EXISTS reviewed_at,
  DROP COLUMN IF EXISTS submitted_at,
  DROP COLUMN IF EXISTS extra_info,
  DROP COLUMN IF EXISTS rules,
  DROP COLUMN IF EXISTS listing_status;

DROP FUNCTION IF EXISTS realkost_audit(text, text, text, jsonb);
DROP TABLE IF EXISTS audit_log;
DROP FUNCTION IF EXISTS realkost_append_only();
DROP FUNCTION IF EXISTS realkost_actor_id();
DROP FUNCTION IF EXISTS realkost_actor_type();
