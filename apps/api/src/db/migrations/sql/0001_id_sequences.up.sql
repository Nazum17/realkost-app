-- =====================================================================
-- M01 (UP) — ID otomatis yang aman dari bentrok
-- Status: DISETUJUI 12-12-2026, diuji di realkost_migtest (lihat docs/phase-2/LAPORAN-UJI-M01-M04.md).
-- Jalankan dalam SATU transaksi: lewat migrator, atau `psql -1 -v ON_ERROR_STOP=1 -f`.
--
-- Tujuan:
--   * Setiap tabel ber-ID varchar(10) mendapat sequence + DEFAULT, sehingga ID
--     dibuat atomik oleh PostgreSQL (aman untuk insert bersamaan), bukan oleh aplikasi.
--   * Format tetap seperti data asli ('001', '012'), dan tetap benar setelah 999
--     ('1000', bukan '100' seperti bila memakai lpad(...,3) biasa).
--   * Memperbaiki sequence roomphoto yang tertinggal (last_value 1, max photo_id 8).
-- Tidak mengubah satu baris data pun.
-- =====================================================================

-- 1. Pemeriksaan awal: semua ID yang ada harus berupa angka.
DO $$
DECLARE
  bad integer;
BEGIN
  SELECT (SELECT count(*) FROM owner          WHERE owner_id    !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM customer       WHERE cust_id     !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM boardinghouse  WHERE b_house_id  !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM room           WHERE room_id     !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM facility       WHERE facility_id !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM booking        WHERE booking_id  !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM payment        WHERE payment_id  !~ '^[0-9]{1,10}$')
       + (SELECT count(*) FROM customerreview WHERE review_id   !~ '^[0-9]{1,10}$')
    INTO bad;
  IF bad > 0 THEN
    RAISE EXCEPTION 'M01 dibatalkan: ada % ID non-numerik. Periksa data dulu.', bad;
  END IF;
END
$$;

-- 2. Pembuat ID terformat. Minimal 3 digit, tidak pernah memotong angka.
--    lpad('1000', 3, '0') = '100'  -> SALAH (bentrok)
--    lpad('1000', greatest(3, 4), '0') = '1000' -> benar
CREATE FUNCTION realkost_next_id(seq regclass)
RETURNS varchar
LANGUAGE sql
VOLATILE
AS $$
  SELECT lpad(v::text, greatest(3, length(v::text)), '0')::varchar
  FROM nextval(seq) AS v
$$;

COMMENT ON FUNCTION realkost_next_id(regclass) IS
  'ID varchar terformat dari sequence: 001, 002, ..., 999, 1000. Maks 10 digit (MAXVALUE sequence).';

-- 3. Sequence per tabel. MAXVALUE 9999999999 menjamin hasilnya muat di varchar(10).
--    setval(..., max+1, false) => nilai berikutnya tepat max+1.
CREATE SEQUENCE owner_id_seq          AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE customer_id_seq       AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE boardinghouse_id_seq  AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE room_id_seq           AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE facility_id_seq       AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE booking_id_seq        AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE payment_id_seq        AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;
CREATE SEQUENCE customerreview_id_seq AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;

SELECT setval('owner_id_seq',          COALESCE((SELECT max(owner_id::bigint)    FROM owner), 0) + 1,          false);
SELECT setval('customer_id_seq',       COALESCE((SELECT max(cust_id::bigint)     FROM customer), 0) + 1,       false);
SELECT setval('boardinghouse_id_seq',  COALESCE((SELECT max(b_house_id::bigint)  FROM boardinghouse), 0) + 1,  false);
SELECT setval('room_id_seq',           COALESCE((SELECT max(room_id::bigint)     FROM room), 0) + 1,           false);
SELECT setval('facility_id_seq',       COALESCE((SELECT max(facility_id::bigint) FROM facility), 0) + 1,       false);
SELECT setval('booking_id_seq',        COALESCE((SELECT max(booking_id::bigint)  FROM booking), 0) + 1,        false);
SELECT setval('payment_id_seq',        COALESCE((SELECT max(payment_id::bigint)  FROM payment), 0) + 1,        false);
SELECT setval('customerreview_id_seq', COALESCE((SELECT max(review_id::bigint)   FROM customerreview), 0) + 1, false);

ALTER SEQUENCE owner_id_seq          OWNED BY owner.owner_id;
ALTER SEQUENCE customer_id_seq       OWNED BY customer.cust_id;
ALTER SEQUENCE boardinghouse_id_seq  OWNED BY boardinghouse.b_house_id;
ALTER SEQUENCE room_id_seq           OWNED BY room.room_id;
ALTER SEQUENCE facility_id_seq       OWNED BY facility.facility_id;
ALTER SEQUENCE booking_id_seq        OWNED BY booking.booking_id;
ALTER SEQUENCE payment_id_seq        OWNED BY payment.payment_id;
ALTER SEQUENCE customerreview_id_seq OWNED BY customerreview.review_id;

-- 4. DEFAULT pada kolom ID. Kolom, tipe, dan isinya tidak berubah.
ALTER TABLE owner          ALTER COLUMN owner_id    SET DEFAULT realkost_next_id('owner_id_seq');
ALTER TABLE customer       ALTER COLUMN cust_id     SET DEFAULT realkost_next_id('customer_id_seq');
ALTER TABLE boardinghouse  ALTER COLUMN b_house_id  SET DEFAULT realkost_next_id('boardinghouse_id_seq');
ALTER TABLE room           ALTER COLUMN room_id     SET DEFAULT realkost_next_id('room_id_seq');
ALTER TABLE facility       ALTER COLUMN facility_id SET DEFAULT realkost_next_id('facility_id_seq');
ALTER TABLE booking        ALTER COLUMN booking_id  SET DEFAULT realkost_next_id('booking_id_seq');
ALTER TABLE payment        ALTER COLUMN payment_id  SET DEFAULT realkost_next_id('payment_id_seq');
ALTER TABLE customerreview ALTER COLUMN review_id   SET DEFAULT realkost_next_id('customerreview_id_seq');

-- 5. Perbaikan bug bawaan dump: sequence foto masih di 1 padahal photo_id terbesar 8.
--    Tanpa ini, insert foto pertama akan gagal (duplicate key photo_id = 1).
SELECT setval(
  'roomphoto_photo_id_seq',
  COALESCE((SELECT max(photo_id) FROM roomphoto), 1),
  (SELECT max(photo_id) FROM roomphoto) IS NOT NULL
);
