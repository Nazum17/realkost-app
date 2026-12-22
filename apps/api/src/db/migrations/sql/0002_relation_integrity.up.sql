-- =====================================================================
-- M02 (UP) — Integritas relasi
-- Status: DISETUJUI 12-12-2026, diuji di realkost_migtest (lihat docs/phase-2/LAPORAN-UJI-M01-M04.md). Jalankan dalam SATU transaksi.
--
-- Tujuan:
--   * Kolom FK inti wajib terisi (NOT NULL): kos harus punya pemilik, kamar harus punya
--     kos, booking harus punya kamar dan penyewa, pembayaran harus punya booking.
--   * Menghentikan "hapus berantai" pada data transaksi. Di skema asli, menghapus satu
--     owner ikut menghapus semua kos, kamar, booking, PEMBAYARAN, dan ulasannya.
--     Setelah M02, penghapusan seperti itu DITOLAK (ON DELETE RESTRICT); data dinonaktifkan
--     lewat soft delete (M03).
--   * CASCADE tetap dipertahankan untuk data turunan yang memang ikut induknya:
--     roomfacility (fasilitas per kamar) dan roomphoto (foto).
--   * Indeks untuk setiap kolom FK (PostgreSQL tidak membuatnya otomatis).
--   * Perilaku ON UPDATE setiap FK sama persis dengan aslinya.
-- Tidak mengubah satu baris data pun.
-- =====================================================================

-- 1. Pemeriksaan awal: tidak boleh ada FK bernilai NULL.
DO $$
DECLARE
  n integer;
BEGIN
  SELECT (SELECT count(*) FROM boardinghouse WHERE owner_id   IS NULL)
       + (SELECT count(*) FROM room          WHERE b_house_id IS NULL)
       + (SELECT count(*) FROM booking       WHERE room_id    IS NULL)
       + (SELECT count(*) FROM booking       WHERE cust_id    IS NULL)
       + (SELECT count(*) FROM payment       WHERE booking_id IS NULL)
    INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION 'M02 dibatalkan: ada % baris dengan FK kosong. Perbaiki data dulu.', n;
  END IF;
END
$$;

-- 2. FK wajib terisi.
ALTER TABLE boardinghouse ALTER COLUMN owner_id   SET NOT NULL;
ALTER TABLE room          ALTER COLUMN b_house_id SET NOT NULL;
ALTER TABLE booking       ALTER COLUMN room_id    SET NOT NULL;
ALTER TABLE booking       ALTER COLUMN cust_id    SET NOT NULL;
ALTER TABLE payment       ALTER COLUMN booking_id SET NOT NULL;

-- 3. CASCADE -> RESTRICT pada data inti & transaksi. Nama constraint dipertahankan.
ALTER TABLE boardinghouse
  DROP CONSTRAINT fk_b_house_owner,
  ADD  CONSTRAINT fk_b_house_owner FOREIGN KEY (owner_id)
       REFERENCES owner (owner_id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE room
  DROP CONSTRAINT fk_room_boardinghouse,
  ADD  CONSTRAINT fk_room_boardinghouse FOREIGN KEY (b_house_id)
       REFERENCES boardinghouse (b_house_id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE booking
  DROP CONSTRAINT fk_booking_room,
  ADD  CONSTRAINT fk_booking_room FOREIGN KEY (room_id)
       REFERENCES room (room_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  DROP CONSTRAINT fk_cust_id,
  ADD  CONSTRAINT fk_cust_id FOREIGN KEY (cust_id)
       REFERENCES customer (cust_id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE payment
  DROP CONSTRAINT fk_payment_booking,
  ADD  CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id)
       REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE RESTRICT;

-- customerreview: ON UPDATE asli = NO ACTION, dipertahankan.
ALTER TABLE customerreview
  DROP CONSTRAINT fk_review_booking,
  ADD  CONSTRAINT fk_review_booking FOREIGN KEY (booking_id)
       REFERENCES booking (booking_id) ON UPDATE NO ACTION ON DELETE RESTRICT,
  DROP CONSTRAINT fk_review_cust,
  ADD  CONSTRAINT fk_review_cust FOREIGN KEY (cust_id)
       REFERENCES customer (cust_id) ON UPDATE NO ACTION ON DELETE RESTRICT,
  DROP CONSTRAINT fk_review_bhouse,
  ADD  CONSTRAINT fk_review_bhouse FOREIGN KEY (b_house_id)
       REFERENCES boardinghouse (b_house_id) ON UPDATE NO ACTION ON DELETE RESTRICT;

-- roomfacility (fk_rf_room, fk_rf_facility) dan roomphoto (fk_photo_room, fk_photo_bhouse)
-- TIDAK diubah: tetap ON DELETE CASCADE.

-- 4. Indeks kolom FK.
CREATE INDEX boardinghouse_owner_id_idx    ON boardinghouse (owner_id);
CREATE INDEX room_b_house_id_idx           ON room (b_house_id);
CREATE INDEX booking_room_id_idx           ON booking (room_id);
CREATE INDEX booking_cust_id_idx           ON booking (cust_id);
CREATE INDEX payment_booking_id_idx        ON payment (booking_id);
CREATE INDEX customerreview_cust_id_idx    ON customerreview (cust_id);
CREATE INDEX customerreview_b_house_id_idx ON customerreview (b_house_id);
CREATE INDEX roomphoto_b_house_id_idx      ON roomphoto (b_house_id);
CREATE INDEX roomphoto_room_id_idx         ON roomphoto (room_id);
CREATE INDEX roomfacility_facility_id_idx  ON roomfacility (facility_id);
-- customerreview.booking_id sudah punya indeks unik (customerreview_booking_id_key).
-- roomfacility.room_id tercakup oleh PK (room_id, facility_id).
