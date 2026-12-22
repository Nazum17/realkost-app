-- =====================================================================
-- M03 (UP) — Timestamp & soft delete
-- Status: DISETUJUI 12-12-2026, diuji di realkost_migtest (lihat docs/phase-2/LAPORAN-UJI-M01-M04.md). Jalankan dalam SATU transaksi.
--
-- Tujuan:
--   * created_at / updated_at pada tabel inti dan transaksi, untuk urutan, audit, dan
--     tampilan "diperbarui ...".
--   * deleted_at (soft delete) pada data yang boleh "dihapus" pengguna. Baris tidak
--     benar-benar hilang, sehingga riwayat booking & pembayaran tetap utuh (pasangan M02).
--   * booking & payment TIDAK diberi deleted_at: transaksi tidak pernah dihapus, statusnya
--     yang berubah (dibatalkan, kedaluwarsa, dsb.).
--   * updated_at diisi otomatis oleh trigger pada setiap UPDATE.
--
-- Data yang ada:
--   * Baris lama mendapat created_at = waktu migrasi (tanggal pembuatan aslinya tidak
--     tercatat di dump), KECUALI yang punya tanggal asli:
--       booking.created_at        <- booking_date   (00:00 WIB)
--       payment.created_at        <- payment_date   (00:00 WIB)
--       customerreview.created_at <- review_date    (dibaca sebagai WIB)
--   * deleted_at = NULL untuk semua baris (tidak ada yang terhapus).
-- =====================================================================

-- 1. Kolom. ADD COLUMN ... DEFAULT now() tidak menulis ulang tabel (fast default).
ALTER TABLE owner
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE customer
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE boardinghouse
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE room
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE roomphoto
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE customerreview
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE booking
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE payment
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- 2. Isi dari tanggal asli bila ada. Dilakukan SEBELUM trigger dibuat,
--    supaya updated_at tidak tertimpa now().
UPDATE booking
   SET created_at = booking_date::timestamp AT TIME ZONE 'Asia/Jakarta',
       updated_at = booking_date::timestamp AT TIME ZONE 'Asia/Jakarta'
 WHERE booking_date IS NOT NULL;

UPDATE payment
   SET created_at = payment_date::timestamp AT TIME ZONE 'Asia/Jakarta',
       updated_at = payment_date::timestamp AT TIME ZONE 'Asia/Jakarta'
 WHERE payment_date IS NOT NULL;

UPDATE customerreview
   SET created_at = review_date AT TIME ZONE 'Asia/Jakarta',
       updated_at = review_date AT TIME ZONE 'Asia/Jakarta'
 WHERE review_date IS NOT NULL;

-- 3. Trigger updated_at.
CREATE FUNCTION realkost_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER owner_touch_updated_at          BEFORE UPDATE ON owner          FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER customer_touch_updated_at       BEFORE UPDATE ON customer       FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER boardinghouse_touch_updated_at  BEFORE UPDATE ON boardinghouse  FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER room_touch_updated_at           BEFORE UPDATE ON room           FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER roomphoto_touch_updated_at      BEFORE UPDATE ON roomphoto      FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER customerreview_touch_updated_at BEFORE UPDATE ON customerreview FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER booking_touch_updated_at        BEFORE UPDATE ON booking        FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
CREATE TRIGGER payment_touch_updated_at        BEFORE UPDATE ON payment        FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();
