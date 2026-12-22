-- =====================================================================
-- M01 (DOWN) — mengembalikan kolom ID ke kondisi asli (tanpa DEFAULT).
-- Syarat: M04 sudah di-rollback (tabel admin memakai realkost_next_id).
-- Data tidak berubah. ID yang sudah dibuat lewat sequence tetap ada.
-- =====================================================================

DO $$
BEGIN
  IF to_regclass('public.admin') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback M01 ditolak: rollback M04 dulu (tabel admin masih ada).';
  END IF;
END
$$;

ALTER TABLE owner          ALTER COLUMN owner_id    DROP DEFAULT;
ALTER TABLE customer       ALTER COLUMN cust_id     DROP DEFAULT;
ALTER TABLE boardinghouse  ALTER COLUMN b_house_id  DROP DEFAULT;
ALTER TABLE room           ALTER COLUMN room_id     DROP DEFAULT;
ALTER TABLE facility       ALTER COLUMN facility_id DROP DEFAULT;
ALTER TABLE booking        ALTER COLUMN booking_id  DROP DEFAULT;
ALTER TABLE payment        ALTER COLUMN payment_id  DROP DEFAULT;
ALTER TABLE customerreview ALTER COLUMN review_id   DROP DEFAULT;

DROP SEQUENCE owner_id_seq;
DROP SEQUENCE customer_id_seq;
DROP SEQUENCE boardinghouse_id_seq;
DROP SEQUENCE room_id_seq;
DROP SEQUENCE facility_id_seq;
DROP SEQUENCE booking_id_seq;
DROP SEQUENCE payment_id_seq;
DROP SEQUENCE customerreview_id_seq;

DROP FUNCTION realkost_next_id(regclass);

-- Catatan: posisi roomphoto_photo_id_seq SENGAJA tidak dikembalikan ke 1.
-- Mengembalikannya hanya memunculkan lagi bug "duplicate key" pada insert foto
-- dan tidak mengubah struktur apa pun. Bila tetap ingin identik dengan dump:
--   SELECT setval('roomphoto_photo_id_seq', 1, false);
