-- RealKost — Database Technology (LEC) final project, combined SQL file (PostgreSQL 18, run with psql).
-- Order: 1) DDL (schema realkost)  2) DML (synthetic sample data)  3) Advanced SQL (views, GROUP BY/HAVING/JOIN, procedures, functions, triggers).
-- Run in an EMPTY test database, e.g.:  createdb realkost_test  &&  psql -d realkost_test -f RealKost_AoL_Database_Technology_LEC.sql
-- All names, e-mail addresses (@example.com) and phone numbers in the sample data are fictitious.

-- =====================================================================
-- PART 1 — DDL
-- =====================================================================

-- =====================================================================
-- 10_SQL_DDL.sql — Skema relasional RealKost hasil normalisasi (3NF/BCNF)
-- DBMS     : PostgreSQL 18 (diuji pada database terpisah realkost_dbtech)
-- Skema    : realkost   (TIDAK menyentuh database aplikasi realkost_dev)
-- Sumber   : 06_Normalization_UNF_to_3NF.md, 09_Relational_Schema.md
-- Catatan  : Nama tabel/kolom mengikuti implementasi RealKost (realkost_dev) agar mudah dipetakan;
--            kolom operasional aplikasi (password hash, sesi, audit, moderasi, foto) di luar cakupan tugas.
-- Skrip ini idempoten: skema realkost dibuat ulang setiap dijalankan (hanya di realkost_dbtech).
-- =====================================================================

SET client_min_messages = warning;
DROP SCHEMA IF EXISTS realkost CASCADE;
CREATE SCHEMA realkost;
SET search_path TO realkost;

-- Dibutuhkan untuk EXCLUDE constraint yang menggabungkan "=" (btree) dan "&&" (range) dalam satu indeks GiST.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

-- ---------------------------------------------------------------------
-- 1. OWNER — pemilik kos
--    FD: owner_id → owner_name, owner_email, owner_phone ; owner_email → owner_id
-- ---------------------------------------------------------------------
CREATE TABLE owner (
  owner_id     varchar(10)  PRIMARY KEY,
  owner_name   varchar(100) NOT NULL CHECK (length(btrim(owner_name)) >= 2),
  owner_email  varchar(254) NOT NULL UNIQUE CHECK (owner_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  owner_phone  varchar(20)  CHECK (owner_phone ~ '^0[0-9]{8,14}$'),
  created_at   timestamptz  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 2. CUSTOMER — penyewa
--    FD: cust_id → cust_name, cust_email, cust_phone, cust_gender ; cust_email → cust_id
-- ---------------------------------------------------------------------
CREATE TABLE customer (
  cust_id      varchar(10)  PRIMARY KEY,
  cust_name    varchar(100) NOT NULL CHECK (length(btrim(cust_name)) >= 2),
  cust_email   varchar(254) NOT NULL UNIQUE CHECK (cust_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  cust_phone   varchar(20)  CHECK (cust_phone ~ '^0[0-9]{8,14}$'),
  cust_gender  char(1)      CHECK (cust_gender IN ('L', 'P')),
  created_at   timestamptz  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 3. FACILITY — katalog fasilitas (kamar / umum)
--    FD: facility_id → facility_name, facility_type ; facility_name → facility_id
-- ---------------------------------------------------------------------
CREATE TABLE facility (
  facility_id    varchar(10) PRIMARY KEY,
  facility_name  varchar(60) NOT NULL UNIQUE,
  facility_type  varchar(10) NOT NULL CHECK (facility_type IN ('Room', 'Public'))
);

-- ---------------------------------------------------------------------
-- 4. BOARDING_HOUSE — listing kos
--    FD: b_house_id → owner_id, place_name, house_type, address, district, city, listing_status
--    district TIDAK menentukan city (kontra-contoh: Sukajadi di Bandung dan Pekanbaru),
--    sehingga keduanya tetap atribut kos dan tidak dipisah menjadi tabel sendiri.
-- ---------------------------------------------------------------------
CREATE TABLE boarding_house (
  b_house_id      varchar(10)  PRIMARY KEY,
  owner_id        varchar(10)  NOT NULL REFERENCES owner (owner_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  place_name      varchar(100) NOT NULL CHECK (length(btrim(place_name)) >= 3),
  house_type      varchar(6)   NOT NULL CHECK (house_type IN ('Putra', 'Putri', 'Campur')),
  address         varchar(200) NOT NULL CHECK (length(btrim(address)) >= 5),
  district        varchar(60)  NOT NULL,
  city            varchar(60)  NOT NULL,
  listing_status  varchar(15)  NOT NULL DEFAULT 'draft'
                  CHECK (listing_status IN ('draft', 'pending_review', 'approved', 'rejected', 'suspended')),
  created_at      timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX boarding_house_owner_idx ON boarding_house (owner_id);
CREATE INDEX boarding_house_city_idx  ON boarding_house (city, district);

-- ---------------------------------------------------------------------
-- 5. HOUSE_FACILITY — fasilitas umum per kos (relasi M:N)
-- ---------------------------------------------------------------------
CREATE TABLE house_facility (
  b_house_id   varchar(10) NOT NULL REFERENCES boarding_house (b_house_id) ON UPDATE CASCADE ON DELETE CASCADE,
  facility_id  varchar(10) NOT NULL REFERENCES facility (facility_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  PRIMARY KEY (b_house_id, facility_id)
);

-- ---------------------------------------------------------------------
-- 6. ROOM — kamar
--    FD: room_id → b_house_id, room_number, room_floor, room_size, max_occupancy, monthly_price,
--                  min_rent_months, room_status
--        {b_house_id, room_number} → room_id   (candidate key kedua → UNIQUE)
-- ---------------------------------------------------------------------
CREATE TABLE room (
  room_id          varchar(10)   PRIMARY KEY,
  b_house_id       varchar(10)   NOT NULL REFERENCES boarding_house (b_house_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  room_number      varchar(20)   NOT NULL,
  room_floor       smallint      CHECK (room_floor BETWEEN -5 AND 100),
  room_size        varchar(20),
  max_occupancy    smallint      NOT NULL DEFAULT 1 CHECK (max_occupancy BETWEEN 1 AND 10),
  monthly_price    numeric(12,0) NOT NULL CHECK (monthly_price > 0 AND monthly_price <= 100000000),
  min_rent_months  smallint      NOT NULL DEFAULT 1 CHECK (min_rent_months BETWEEN 1 AND 24),
  room_status      varchar(12)   NOT NULL DEFAULT 'Available' CHECK (room_status IN ('Available', 'Occupied', 'Unavailable')),
  CONSTRAINT room_number_per_house_uq UNIQUE (b_house_id, room_number)
);

-- ---------------------------------------------------------------------
-- 7. ROOM_FACILITY — fasilitas kamar beserta jumlahnya (relasi M:N dengan atribut)
--    FD: {room_id, facility_id} → quantity
-- ---------------------------------------------------------------------
CREATE TABLE room_facility (
  room_id      varchar(10) NOT NULL REFERENCES room (room_id) ON UPDATE CASCADE ON DELETE CASCADE,
  facility_id  varchar(10) NOT NULL REFERENCES facility (facility_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  quantity     smallint    NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (room_id, facility_id)
);

-- ---------------------------------------------------------------------
-- 8. BOOKING — pengajuan & kontrak sewa
--    FD: booking_id → cust_id, room_id, booking_date, date_initiation, rent_duration, price_per_month, booking_status
--    price_per_month = harga yang DISEPAKATI saat booking (bukan turunan room.monthly_price; harga kamar bisa berubah).
--    end_date dan total_price adalah atribut TURUNAN ({date_initiation, rent_duration} → end_date,
--    {price_per_month, rent_duration} → total_price). Pada skema logis 3NF keduanya dihapus; secara fisik
--    disimpan sebagai GENERATED column sehingga dihitung DBMS dan tidak mungkin tidak konsisten.
-- ---------------------------------------------------------------------
CREATE TABLE booking (
  booking_id       varchar(10)   PRIMARY KEY,
  cust_id          varchar(10)   NOT NULL REFERENCES customer (cust_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  room_id          varchar(10)   NOT NULL REFERENCES room (room_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  booking_date     date          NOT NULL DEFAULT current_date,
  date_initiation  date          NOT NULL,
  rent_duration    smallint      NOT NULL CHECK (rent_duration BETWEEN 1 AND 36),
  price_per_month  numeric(12,0) NOT NULL CHECK (price_per_month > 0),
  booking_status   varchar(16)   NOT NULL DEFAULT 'Pending'
                   CHECK (booking_status IN ('Pending', 'AwaitingPayment', 'Confirmed', 'Active',
                                             'Completed', 'Rejected', 'Cancelled', 'Expired')),
  end_date         date          GENERATED ALWAYS AS ((date_initiation + rent_duration * interval '1 month')::date) STORED,
  total_price      numeric(14,0) GENERATED ALWAYS AS (price_per_month * rent_duration) STORED,
  CONSTRAINT booking_start_after_request_chk CHECK (date_initiation >= booking_date),
  -- Mencegah double-booking: kamar yang sama tidak boleh punya dua booking yang menahan kamar
  -- (AwaitingPayment / Confirmed / Active) dengan rentang tanggal beririsan.
  CONSTRAINT booking_no_overlap EXCLUDE USING gist (
    room_id WITH =,
    daterange(date_initiation, end_date, '[)') WITH &&
  ) WHERE (booking_status IN ('AwaitingPayment', 'Confirmed', 'Active'))
);
CREATE INDEX booking_cust_idx ON booking (cust_id);
CREATE INDEX booking_room_idx ON booking (room_id, date_initiation);

-- ---------------------------------------------------------------------
-- 9. PAYMENT — percobaan pembayaran (satu booking bisa punya beberapa percobaan)
--    FD: payment_id → booking_id, order_id, payment_type, payment_total, payment_status, paid_at
--        order_id → payment_id   (candidate key kedua → UNIQUE)
--    payment_total adalah nominal transaksi yang dilaporkan payment gateway (fakta tersendiri);
--    kesamaannya dengan booking.total_price adalah ATURAN BISNIS yang dicek trigger, bukan FD.
-- ---------------------------------------------------------------------
CREATE TABLE payment (
  payment_id      varchar(10)   PRIMARY KEY,
  booking_id      varchar(10)   NOT NULL REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  order_id        varchar(50)   NOT NULL UNIQUE,
  payment_type    varchar(20)   CHECK (payment_type IN ('bank_transfer', 'qris', 'gopay', 'credit_card')),
  payment_total   numeric(14,0) NOT NULL CHECK (payment_total > 0),
  payment_status  varchar(10)   NOT NULL DEFAULT 'Unpaid'
                  CHECK (payment_status IN ('Unpaid', 'Paid', 'Failed', 'Expired', 'Cancelled', 'Refunded')),
  paid_at         timestamp,
  CONSTRAINT payment_paid_at_chk CHECK ((payment_status IN ('Paid', 'Refunded')) = (paid_at IS NOT NULL))
);
CREATE INDEX payment_booking_idx ON payment (booking_id);
-- Paling banyak satu tagihan terbuka (Unpaid) per booking.
CREATE UNIQUE INDEX payment_one_open_per_booking ON payment (booking_id) WHERE payment_status = 'Unpaid';

-- Aturan lintas tabel: pembayaran yang lunas harus bernominal sama dengan total booking.
CREATE FUNCTION payment_amount_matches_booking() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE expected numeric;
BEGIN
  IF NEW.payment_status = 'Paid' THEN
    SELECT total_price INTO expected FROM booking WHERE booking_id = NEW.booking_id;
    IF NEW.payment_total <> expected THEN
      RAISE EXCEPTION 'Nominal pembayaran % tidak sama dengan total booking %', NEW.payment_total, expected
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_amount_check BEFORE INSERT OR UPDATE ON payment
  FOR EACH ROW EXECUTE FUNCTION payment_amount_matches_booking();

-- ---------------------------------------------------------------------
-- 10. REVIEW — ulasan; satu booking paling banyak satu ulasan (relasi 1:0..1)
--     FD: booking_id → rating, comment, review_date, owner_reply
--     (Implementasi realkost_dev memakai surrogate key review_id + UNIQUE(booking_id); setara.)
-- ---------------------------------------------------------------------
CREATE TABLE review (
  booking_id   varchar(10) PRIMARY KEY REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  rating       smallint    NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment      text        CHECK (comment IS NULL OR length(comment) <= 2000),
  review_date  date        NOT NULL DEFAULT current_date,
  owner_reply  text        CHECK (owner_reply IS NULL OR length(btrim(owner_reply)) BETWEEN 2 AND 1000)
);

-- Aturan lintas tabel: ulasan hanya untuk booking yang sudah Completed dan masa sewanya telah berakhir.
CREATE FUNCTION review_requires_completed_booking() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE b record;
BEGIN
  SELECT booking_status, end_date INTO b FROM booking WHERE booking_id = NEW.booking_id;
  IF b.booking_status <> 'Completed' OR NEW.review_date < b.end_date THEN
    RAISE EXCEPTION 'Ulasan hanya untuk booking Completed setelah masa sewa berakhir (booking %)', NEW.booking_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER review_completed_check BEFORE INSERT OR UPDATE ON review
  FOR EACH ROW EXECUTE FUNCTION review_requires_completed_booking();

COMMENT ON SCHEMA realkost IS 'Skema akademik RealKost hasil normalisasi (tugas Database Technology). Data sintetis.';

-- =====================================================================
-- PART 2 — DML
-- =====================================================================

-- 11_SQL_DML.sql — Data contoh (SINTETIS) untuk skema realkost pada database uji realkost_dbtech.
-- Dihasilkan otomatis oleh tools/generate.mjs dari sumber yang sama dengan 02_Dataset_UNF.csv,
-- sehingga isi tabel ini identik dengan hasil normalisasi dataset UNF (dibuktikan di sql/31_verify_lossless.sql).
-- Semua nama, email (@example.com), telepon, dan alamat jalan adalah fiktif.
-- Kolom end_date dan total_price pada booking TIDAK diisi: keduanya kolom turunan (GENERATED).
SET search_path TO realkost;
BEGIN;

INSERT INTO owner (owner_id, owner_name, owner_email, owner_phone) VALUES
  ('O001', 'Hendra Wijaya', 'hendra.wijaya@example.com', '081233450101'),
  ('O002', 'Siti Rahmawati', 'siti.rahmawati@example.com', '081233450102'),
  ('O003', 'Bambang Prasetyo', 'bambang.prasetyo@example.com', '081233450103'),
  ('O004', 'Dewi Lestari', 'dewi.lestari@example.com', '081233450104');

INSERT INTO customer (cust_id, cust_name, cust_email, cust_phone, cust_gender) VALUES
  ('C001', 'Rizky Pratama', 'rizky.pratama@example.com', '085710000001', 'L'),
  ('C002', 'Ayu Kartika', 'ayu.kartika@example.com', '085710000002', 'P'),
  ('C003', 'Fajar Nugroho', 'fajar.nugroho@example.com', '085710000003', 'L'),
  ('C004', 'Nadia Putri', 'nadia.putri@example.com', '085710000004', 'P'),
  ('C005', 'Rizky Pratama', 'rizky.p.2003@example.com', '085710000005', 'L'),
  ('C006', 'Intan Permatasari', 'intan.permata@example.com', '085710000006', 'P'),
  ('C007', 'Dimas Saputra', 'dimas.saputra@example.com', '085710000007', 'L'),
  ('C008', 'Larasati Wulandari', 'larasati.w@example.com', '085710000008', 'P'),
  ('C009', 'Yoga Aditya', 'yoga.aditya@example.com', '085710000009', 'L'),
  ('C010', 'Melati Anggraini', 'melati.anggraini@example.com', '085710000010', 'P'),
  ('C011', 'Bagus Setiawan', 'bagus.setiawan@example.com', '085710000011', 'L'),
  ('C012', 'Putri Maharani', 'putri.maharani@example.com', '085710000012', 'P');

INSERT INTO facility (facility_id, facility_name, facility_type) VALUES
  ('F001', 'AC', 'Room'),
  ('F002', 'WiFi 100 Mbps', 'Public'),
  ('F003', 'Kamar Mandi Dalam', 'Room'),
  ('F004', 'Kasur Springbed', 'Room'),
  ('F005', 'Lemari Pakaian', 'Room'),
  ('F006', 'Meja Belajar', 'Room'),
  ('F007', 'Dapur Bersama', 'Public'),
  ('F008', 'Parkir Motor Luas', 'Public'),
  ('F009', 'Water Heater', 'Room'),
  ('F010', 'CCTV 24 Jam', 'Public'),
  ('F011', 'Kamar Mandi Luar', 'Room'),
  ('F012', 'Kipas Angin', 'Room'),
  ('F013', 'Jendela', 'Room'),
  ('F014', 'Laundry', 'Public'),
  ('F015', 'Akses 24 Jam', 'Public'),
  ('F016', 'Ruang Tamu Bersama', 'Public'),
  ('F017', 'Mushola', 'Public');

INSERT INTO boarding_house (b_house_id, owner_id, place_name, house_type, address, district, city, listing_status) VALUES
  ('H001', 'O001', 'Kos Griya Lowokwaru', 'Putra', 'Jl. Kenanga Gg. 3 No. 12', 'Lowokwaru', 'Malang', 'approved'),
  ('H002', 'O001', 'Kos Melati Dinoyo', 'Putri', 'Jl. Melati Gg. 9 No. 4', 'Lowokwaru', 'Malang', 'approved'),
  ('H003', 'O002', 'Kos Cendana Asri', 'Campur', 'Jl. Cendana No. 15', 'Gondokusuman', 'Yogyakarta', 'approved'),
  ('H004', 'O003', 'Kos Dago Hijau', 'Putra', 'Jl. Flamboyan No. 8', 'Coblong', 'Bandung', 'approved'),
  ('H005', 'O003', 'Kos Sukajadi Indah', 'Campur', 'Jl. Anggrek No. 30', 'Sukajadi', 'Bandung', 'suspended'),
  ('H006', 'O004', 'Kos Sukajadi Permai', 'Putri', 'Jl. Kamboja No. 45', 'Sukajadi', 'Pekanbaru', 'approved');

INSERT INTO house_facility (b_house_id, facility_id) VALUES
  ('H001', 'F002'),
  ('H001', 'F008'),
  ('H001', 'F010'),
  ('H002', 'F002'),
  ('H002', 'F007'),
  ('H002', 'F014'),
  ('H003', 'F002'),
  ('H003', 'F007'),
  ('H003', 'F015'),
  ('H004', 'F002'),
  ('H004', 'F008'),
  ('H004', 'F017'),
  ('H005', 'F002'),
  ('H005', 'F010'),
  ('H005', 'F016'),
  ('H006', 'F002'),
  ('H006', 'F007'),
  ('H006', 'F010');

INSERT INTO room (room_id, b_house_id, room_number, room_floor, room_size, max_occupancy, monthly_price, min_rent_months, room_status) VALUES
  ('R001', 'H001', 'A1', 1, '3x4 m', 1, 1300000, 1, 'Occupied'),
  ('R002', 'H001', 'A2', 1, '3x3 m', 1, 950000, 1, 'Available'),
  ('R003', 'H001', 'B1', 2, '3x4 m', 1, 1300000, 3, 'Occupied'),
  ('R004', 'H002', '101', 1, '3x4 m', 1, 1100000, 1, 'Available'),
  ('R005', 'H002', '102', 1, '4x4 m', 2, 1500000, 6, 'Occupied'),
  ('R006', 'H003', 'A1', 1, '3x4 m', 1, 1250000, 1, 'Occupied'),
  ('R007', 'H003', 'A2', 1, '3x4 m', 1, 1250000, 1, 'Available'),
  ('R008', 'H004', 'A1', 1, '3x3 m', 1, 1000000, 1, 'Available'),
  ('R009', 'H004', 'A2', 2, '3x4 m', 1, 1400000, 1, 'Occupied'),
  ('R010', 'H005', '1', 1, '3x4 m', 1, 1150000, 1, 'Unavailable'),
  ('R011', 'H005', '2', 1, '4x4 m', 2, 1600000, 3, 'Unavailable'),
  ('R012', 'H006', 'A1', 1, '3x3 m', 1, 900000, 1, 'Occupied'),
  ('R013', 'H006', 'A2', 1, '3x4 m', 1, 1050000, 1, 'Available');

INSERT INTO room_facility (room_id, facility_id, quantity) VALUES
  ('R001', 'F001', 1),
  ('R001', 'F003', 1),
  ('R001', 'F004', 1),
  ('R001', 'F005', 1),
  ('R002', 'F004', 1),
  ('R002', 'F005', 1),
  ('R002', 'F011', 1),
  ('R002', 'F012', 1),
  ('R003', 'F001', 1),
  ('R003', 'F003', 1),
  ('R003', 'F004', 1),
  ('R003', 'F005', 1),
  ('R003', 'F006', 1),
  ('R004', 'F003', 1),
  ('R004', 'F004', 1),
  ('R004', 'F005', 1),
  ('R004', 'F006', 1),
  ('R004', 'F012', 1),
  ('R005', 'F001', 1),
  ('R005', 'F003', 1),
  ('R005', 'F004', 2),
  ('R005', 'F005', 2),
  ('R005', 'F009', 1),
  ('R006', 'F001', 1),
  ('R006', 'F003', 1),
  ('R006', 'F004', 1),
  ('R006', 'F005', 1),
  ('R007', 'F001', 1),
  ('R007', 'F003', 1),
  ('R007', 'F004', 1),
  ('R007', 'F005', 1),
  ('R008', 'F004', 1),
  ('R008', 'F005', 1),
  ('R008', 'F006', 1),
  ('R008', 'F011', 1),
  ('R008', 'F012', 1),
  ('R009', 'F001', 1),
  ('R009', 'F003', 1),
  ('R009', 'F004', 1),
  ('R009', 'F005', 1),
  ('R009', 'F009', 1),
  ('R010', 'F001', 1),
  ('R010', 'F003', 1),
  ('R010', 'F004', 1),
  ('R011', 'F001', 1),
  ('R011', 'F003', 1),
  ('R011', 'F004', 2),
  ('R011', 'F005', 2),
  ('R012', 'F004', 1),
  ('R012', 'F005', 1),
  ('R012', 'F011', 1),
  ('R012', 'F012', 1),
  ('R013', 'F003', 1),
  ('R013', 'F004', 1),
  ('R013', 'F005', 1),
  ('R013', 'F013', 1);

INSERT INTO booking (booking_id, cust_id, room_id, booking_date, date_initiation, rent_duration, price_per_month, booking_status) VALUES
  ('B001', 'C001', 'R001', '2025-07-10', '2025-08-01', 12, 1200000, 'Completed'),
  ('B002', 'C003', 'R003', '2025-08-20', '2025-09-01', 6, 1250000, 'Completed'),
  ('B003', 'C002', 'R004', '2025-12-01', '2026-01-01', 6, 1050000, 'Completed'),
  ('B004', 'C004', 'R005', '2026-01-05', '2026-02-01', 12, 1500000, 'Active'),
  ('B005', 'C006', 'R006', '2026-02-10', '2026-03-01', 6, 1200000, 'Completed'),
  ('B006', 'C007', 'R006', '2026-09-05', '2026-10-01', 6, 1250000, 'Active'),
  ('B007', 'C009', 'R009', '2026-06-15', '2026-07-01', 12, 1400000, 'Active'),
  ('B008', 'C011', 'R008', '2026-03-01', '2026-03-15', 3, 1000000, 'Completed'),
  ('B009', 'C003', 'R003', '2026-02-20', '2026-03-01', 12, 1300000, 'Active'),
  ('B010', 'C005', 'R002', '2026-11-28', '2027-01-02', 6, 950000, 'Confirmed'),
  ('B011', 'C001', 'R001', '2026-07-20', '2026-08-01', 12, 1300000, 'Active'),
  ('B012', 'C008', 'R012', '2026-04-25', '2026-05-01', 12, 900000, 'Active'),
  ('B013', 'C010', 'R013', '2026-12-08', '2027-01-01', 3, 1050000, 'AwaitingPayment'),
  ('B014', 'C012', 'R013', '2026-12-07', '2027-01-01', 3, 1050000, 'Rejected'),
  ('B015', 'C006', 'R007', '2026-12-10', '2027-01-05', 6, 1250000, 'Pending'),
  ('B016', 'C002', 'R004', '2026-10-01', '2026-10-15', 3, 1100000, 'Cancelled'),
  ('B017', 'C010', 'R010', '2025-09-01', '2025-10-01', 6, 1100000, 'Completed'),
  ('B018', 'C009', 'R011', '2025-10-10', '2025-11-01', 3, 1550000, 'Expired'),
  ('B019', 'C011', 'R011', '2025-10-20', '2025-11-01', 6, 1550000, 'Completed'),
  ('B020', 'C012', 'R004', '2026-12-11', '2026-12-20', 1, 1100000, 'Pending'),
  ('B021', 'C007', 'R009', '2026-05-20', '2026-06-01', 12, 1400000, 'Expired');

INSERT INTO payment (payment_id, booking_id, order_id, payment_type, payment_total, payment_status, paid_at) VALUES
  ('P001', 'B001', 'RK-B001-01', 'bank_transfer', 14400000, 'Paid', '2025-07-11 09:12'),
  ('P002', 'B002', 'RK-B002-01', 'qris', 7500000, 'Expired', NULL),
  ('P003', 'B002', 'RK-B002-02', 'qris', 7500000, 'Paid', '2025-08-22 19:40'),
  ('P004', 'B003', 'RK-B003-01', 'gopay', 6300000, 'Paid', '2025-12-02 08:05'),
  ('P005', 'B004', 'RK-B004-01', 'bank_transfer', 18000000, 'Paid', '2026-01-06 13:30'),
  ('P006', 'B005', 'RK-B005-01', 'qris', 7200000, 'Paid', '2026-02-11 10:15'),
  ('P007', 'B006', 'RK-B006-01', 'qris', 7500000, 'Paid', '2026-09-06 20:01'),
  ('P008', 'B007', 'RK-B007-01', 'credit_card', 16800000, 'Failed', NULL),
  ('P009', 'B007', 'RK-B007-02', 'bank_transfer', 16800000, 'Paid', '2026-06-16 11:45'),
  ('P010', 'B008', 'RK-B008-01', 'gopay', 3000000, 'Paid', '2026-03-02 07:50'),
  ('P011', 'B010', 'RK-B010-01', 'qris', 5700000, 'Paid', '2026-11-29 16:22'),
  ('P012', 'B011', 'RK-B011-01', 'bank_transfer', 15600000, 'Paid', '2026-07-21 09:00'),
  ('P013', 'B012', 'RK-B012-01', 'gopay', 10800000, 'Paid', '2026-04-26 18:10'),
  ('P014', 'B013', 'RK-B013-01', 'qris', 3150000, 'Unpaid', NULL),
  ('P015', 'B016', 'RK-B016-01', 'qris', 3300000, 'Cancelled', NULL),
  ('P016', 'B017', 'RK-B017-01', 'bank_transfer', 6600000, 'Paid', '2025-09-02 14:00'),
  ('P017', 'B018', 'RK-B018-01', 'qris', 4650000, 'Expired', NULL),
  ('P018', 'B019', 'RK-B019-01', 'gopay', 9300000, 'Paid', '2025-10-21 12:30'),
  ('P019', 'B009', 'RK-B009-01', 'bank_transfer', 15600000, 'Paid', '2026-02-21 10:00');

INSERT INTO review (booking_id, rating, comment, review_date, owner_reply) VALUES
  ('B001', 5, 'Kamar bersih dan dekat kampus.', '2026-08-03', 'Terima kasih, sukses kuliahnya!'),
  ('B002', 4, 'Nyaman, tapi parkiran agak sempit.', '2026-03-04', NULL),
  ('B003', 5, 'Ibu kos ramah, lingkungan aman.', '2026-07-02', 'Terima kasih Kak Ayu.'),
  ('B005', 3, 'Wi-Fi sering putus pada malam hari.', '2026-09-03', 'Mohon maaf, router sudah kami ganti.'),
  ('B008', 4, 'Harga sesuai dengan fasilitas.', '2026-06-16', NULL),
  ('B017', 2, 'Air sering mati di pagi hari.', '2026-04-03', NULL),
  ('B019', 4, 'Kamar luas untuk berdua.', '2026-05-02', 'Terima kasih atas ulasannya!');

COMMIT;

-- =====================================================================
-- PART 3 — ADVANCED SQL
-- =====================================================================

-- =====================================================================
-- 50_advanced_sql.sql — Advanced SQL for the RealKost schema (PostgreSQL 18)
-- Runs ONLY in the separate test database realkost_dbtech, after 10_SQL_DDL.sql and 11_SQL_DML.sql.
-- Sections: 1 aggregate views, 2 GROUP BY + HAVING + JOIN, 3 stored procedures, 4 functions, 5 triggers.
-- Objects are (re)created idempotently. Every demonstration that changes data runs inside
-- BEGIN ... ROLLBACK, so the sample data used by the other scripts stays exactly the same.
-- =====================================================================
SET client_min_messages = notice;
SET search_path TO realkost;
\pset footer on

-- =====================================================================
-- 1. AGGREGATE VIEWS
-- =====================================================================
\echo '=== 1a. v_house_revenue: paid revenue and bookings per boarding house ==='
CREATE OR REPLACE VIEW v_house_revenue AS
SELECT h.b_house_id, h.place_name, h.city,
       COUNT(DISTINCT b.booking_id)                                  AS total_bookings,
       COUNT(DISTINCT p.payment_id)                                  AS paid_payments,
       COALESCE(SUM(p.payment_total), 0)                             AS paid_revenue
FROM boarding_house h
LEFT JOIN room r     ON r.b_house_id = h.b_house_id
LEFT JOIN booking b  ON b.room_id = r.room_id
LEFT JOIN payment p  ON p.booking_id = b.booking_id AND p.payment_status = 'Paid'
GROUP BY h.b_house_id, h.place_name, h.city;
SELECT * FROM v_house_revenue ORDER BY paid_revenue DESC;

\echo '=== 1b. v_city_occupancy: room count and occupancy rate per city ==='
CREATE OR REPLACE VIEW v_city_occupancy AS
SELECT h.city,
       COUNT(r.room_id)                                              AS total_rooms,
       COUNT(*) FILTER (WHERE r.room_status = 'Occupied')            AS occupied_rooms,
       COUNT(*) FILTER (WHERE r.room_status = 'Available')           AS available_rooms,
       ROUND(100.0 * COUNT(*) FILTER (WHERE r.room_status = 'Occupied') / COUNT(r.room_id), 1) AS occupancy_pct
FROM boarding_house h
JOIN room r ON r.b_house_id = h.b_house_id
GROUP BY h.city;
SELECT * FROM v_city_occupancy ORDER BY occupancy_pct DESC, city;

\echo '=== 1c. v_house_rating: average rating and number of reviews per boarding house ==='
CREATE OR REPLACE VIEW v_house_rating AS
SELECT h.b_house_id, h.place_name,
       COUNT(rv.booking_id)                AS review_count,
       ROUND(AVG(rv.rating), 2)            AS avg_rating,
       MIN(rv.rating)                      AS lowest_rating,
       MAX(rv.rating)                      AS highest_rating
FROM boarding_house h
LEFT JOIN room r     ON r.b_house_id = h.b_house_id
LEFT JOIN booking b  ON b.room_id = r.room_id
LEFT JOIN review rv  ON rv.booking_id = b.booking_id
GROUP BY h.b_house_id, h.place_name;
SELECT * FROM v_house_rating ORDER BY avg_rating DESC NULLS LAST;

\echo '=== 1d. v_customer_spending: total paid and rental months per customer ==='
CREATE OR REPLACE VIEW v_customer_spending AS
SELECT c.cust_id, c.cust_name,
       COUNT(DISTINCT b.booking_id)                                   AS bookings,
       COALESCE(SUM(b.rent_duration) FILTER (WHERE p.payment_id IS NOT NULL), 0) AS paid_months,
       COALESCE(SUM(p.payment_total), 0)                              AS total_paid
FROM customer c
LEFT JOIN booking b ON b.cust_id = c.cust_id
LEFT JOIN payment p ON p.booking_id = b.booking_id AND p.payment_status = 'Paid'
GROUP BY c.cust_id, c.cust_name;
SELECT * FROM v_customer_spending ORDER BY total_paid DESC;

\echo '=== 1e. v_payment_method_summary: transactions per payment method and status ==='
CREATE OR REPLACE VIEW v_payment_method_summary AS
SELECT payment_type, payment_status, COUNT(*) AS transactions, SUM(payment_total) AS amount
FROM payment
GROUP BY payment_type, payment_status;
SELECT * FROM v_payment_method_summary ORDER BY payment_type, payment_status;

-- =====================================================================
-- 2. GROUP BY + HAVING + JOIN
-- =====================================================================
\echo '=== 2a. Boarding houses with at least 2 reviews and an average rating of 4 or higher ==='
SELECT h.place_name, h.city, COUNT(rv.booking_id) AS reviews, ROUND(AVG(rv.rating), 2) AS avg_rating
FROM boarding_house h
JOIN room r     ON r.b_house_id = h.b_house_id
JOIN booking b  ON b.room_id = r.room_id
JOIN review rv  ON rv.booking_id = b.booking_id
GROUP BY h.b_house_id, h.place_name, h.city
HAVING COUNT(rv.booking_id) >= 2 AND AVG(rv.rating) >= 4
ORDER BY avg_rating DESC;

\echo '=== 2b. Owners whose paid revenue exceeds Rp20,000,000 ==='
SELECT o.owner_id, o.owner_name, COUNT(DISTINCT h.b_house_id) AS houses,
       COUNT(p.payment_id) AS paid_payments, SUM(p.payment_total) AS paid_revenue
FROM owner o
JOIN boarding_house h ON h.owner_id = o.owner_id
JOIN room r           ON r.b_house_id = h.b_house_id
JOIN booking b        ON b.room_id = r.room_id
JOIN payment p        ON p.booking_id = b.booking_id AND p.payment_status = 'Paid'
GROUP BY o.owner_id, o.owner_name
HAVING SUM(p.payment_total) > 20000000
ORDER BY paid_revenue DESC;

\echo '=== 2c. Customers who made more than one booking (any status) ==='
SELECT c.cust_id, c.cust_name, COUNT(b.booking_id) AS bookings,
       STRING_AGG(b.booking_id || ' (' || b.booking_status || ')', ', ' ORDER BY b.booking_id) AS history
FROM customer c
JOIN booking b ON b.cust_id = c.cust_id
GROUP BY c.cust_id, c.cust_name
HAVING COUNT(b.booking_id) > 1
ORDER BY bookings DESC, c.cust_id;

\echo '=== 2d. Facilities offered in at least 3 rooms, with the average price of those rooms ==='
SELECT f.facility_name, COUNT(rf.room_id) AS rooms, ROUND(AVG(r.monthly_price)) AS avg_monthly_price
FROM facility f
JOIN room_facility rf ON rf.facility_id = f.facility_id
JOIN room r           ON r.room_id = rf.room_id
WHERE f.facility_type = 'Room'
GROUP BY f.facility_id, f.facility_name
HAVING COUNT(rf.room_id) >= 3
ORDER BY rooms DESC, f.facility_name;

\echo '=== 2e. Cities whose average room price is above Rp1,100,000 ==='
SELECT h.city, COUNT(r.room_id) AS rooms, ROUND(AVG(r.monthly_price)) AS avg_price,
       MIN(r.monthly_price) AS cheapest, MAX(r.monthly_price) AS most_expensive
FROM boarding_house h
JOIN room r ON r.b_house_id = h.b_house_id
GROUP BY h.city
HAVING AVG(r.monthly_price) > 1100000
ORDER BY avg_price DESC;

-- =====================================================================
-- 4. FUNCTIONS (created before the procedures because the procedures use them)
-- =====================================================================
\echo '=== 4a. fn_room_is_available(room, start, months): no overlapping active booking ==='
CREATE OR REPLACE FUNCTION fn_room_is_available(p_room varchar, p_start date, p_months int)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM room WHERE room_id = p_room AND room_status <> 'Unavailable')
     AND NOT EXISTS (
       SELECT 1 FROM booking b
       WHERE b.room_id = p_room
         AND b.booking_status IN ('AwaitingPayment', 'Confirmed', 'Active')
         AND daterange(b.date_initiation, b.end_date, '[)')
             && daterange(p_start, (p_start + p_months * interval '1 month')::date, '[)'));
$$;
SELECT 'R002 from 2027-01-02' AS test_case, fn_room_is_available('R002', '2027-01-02', 6) AS available
UNION ALL SELECT 'R002 from 2027-08-01', fn_room_is_available('R002', '2027-08-01', 6)
UNION ALL SELECT 'R007 from 2027-01-05', fn_room_is_available('R007', '2027-01-05', 6)
UNION ALL SELECT 'R010 (under repair)', fn_room_is_available('R010', '2027-01-01', 1);

\echo '=== 4b. fn_house_avg_rating(house): average rating, NULL when there is no review ==='
CREATE OR REPLACE FUNCTION fn_house_avg_rating(p_house varchar)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT ROUND(AVG(rv.rating), 2)
  FROM room r JOIN booking b ON b.room_id = r.room_id JOIN review rv ON rv.booking_id = b.booking_id
  WHERE r.b_house_id = p_house;
$$;
SELECT b_house_id, place_name, fn_house_avg_rating(b_house_id) AS avg_rating FROM boarding_house ORDER BY b_house_id;

\echo '=== 4c. fn_owner_revenue(owner, year): paid revenue of one owner in one calendar year ==='
CREATE OR REPLACE FUNCTION fn_owner_revenue(p_owner varchar, p_year int)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(p.payment_total), 0)
  FROM boarding_house h
  JOIN room r    ON r.b_house_id = h.b_house_id
  JOIN booking b ON b.room_id = r.room_id
  JOIN payment p ON p.booking_id = b.booking_id
  WHERE h.owner_id = p_owner AND p.payment_status = 'Paid' AND EXTRACT(YEAR FROM p.paid_at) = p_year;
$$;
SELECT owner_id, owner_name, fn_owner_revenue(owner_id, 2025) AS revenue_2025, fn_owner_revenue(owner_id, 2026) AS revenue_2026
FROM owner ORDER BY owner_id;

\echo '=== 4d. fn_booking_remaining_months(booking, on_date): months left in a rental ==='
CREATE OR REPLACE FUNCTION fn_booking_remaining_months(p_booking varchar, p_on date DEFAULT current_date)
RETURNS int LANGUAGE plpgsql STABLE AS $$
DECLARE b record;
BEGIN
  SELECT date_initiation, end_date, booking_status INTO b FROM booking WHERE booking_id = p_booking;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking % does not exist', p_booking; END IF;
  IF b.booking_status NOT IN ('Confirmed', 'Active') OR p_on >= b.end_date THEN RETURN 0; END IF;
  RETURN (EXTRACT(YEAR FROM age(b.end_date, GREATEST(p_on, b.date_initiation))) * 12
        + EXTRACT(MONTH FROM age(b.end_date, GREATEST(p_on, b.date_initiation))))::int;
END $$;
SELECT booking_id, booking_status, date_initiation, end_date,
       fn_booking_remaining_months(booking_id, DATE '2026-12-22') AS months_left_on_2026_12_22
FROM booking WHERE booking_status IN ('Confirmed', 'Active') ORDER BY booking_id;

\echo '=== 4e. fn_next_id(prefix, table, column): next code such as B022 ==='
CREATE OR REPLACE FUNCTION fn_next_id(p_prefix text, p_table text, p_column text)
RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  EXECUTE format('SELECT COALESCE(MAX(substring(%I FROM %s)::int), 0) + 1 FROM realkost.%I WHERE %I ~ %L',
                 p_column, length(p_prefix) + 1, p_table, p_column, '^' || p_prefix || '[0-9]+$') INTO n;
  RETURN p_prefix || lpad(n::text, 3, '0');
END $$;
SELECT fn_next_id('B', 'booking', 'booking_id') AS next_booking, fn_next_id('P', 'payment', 'payment_id') AS next_payment,
       fn_next_id('R', 'room', 'room_id') AS next_room;

-- =====================================================================
-- 5. TRIGGERS (created before the procedures so the procedure demos also show them firing)
-- =====================================================================
\echo '=== 5a. trg_booking_rules: price snapshot from the room, minimum rental, room must be bookable ==='
CREATE OR REPLACE FUNCTION tf_booking_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  SELECT monthly_price, min_rent_months, room_status INTO r FROM room WHERE room_id = NEW.room_id;
  IF NEW.price_per_month IS NULL THEN NEW.price_per_month := r.monthly_price; END IF;
  IF NEW.rent_duration < r.min_rent_months THEN
    RAISE EXCEPTION 'Room % requires at least % months (requested %)', NEW.room_id, r.min_rent_months, NEW.rent_duration
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND r.room_status = 'Unavailable' THEN
    RAISE EXCEPTION 'Room % is under maintenance and cannot be booked', NEW.room_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
SET client_min_messages = warning; DROP TRIGGER IF EXISTS trg_booking_rules ON booking; SET client_min_messages = notice;
CREATE TRIGGER trg_booking_rules BEFORE INSERT OR UPDATE OF room_id, rent_duration ON booking
  FOR EACH ROW EXECUTE FUNCTION tf_booking_rules();

\echo '=== 5b. trg_room_status_sync: room becomes Occupied when a booking turns Active, Available when it ends ==='
CREATE OR REPLACE FUNCTION tf_room_status_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.booking_status = 'Active' THEN
    UPDATE room SET room_status = 'Occupied' WHERE room_id = NEW.room_id AND room_status <> 'Occupied';
  ELSIF OLD.booking_status = 'Active' AND NEW.booking_status IN ('Completed', 'Cancelled') THEN
    UPDATE room SET room_status = 'Available'
    WHERE room_id = NEW.room_id
      AND NOT EXISTS (SELECT 1 FROM booking WHERE room_id = NEW.room_id AND booking_status = 'Active' AND booking_id <> NEW.booking_id);
  END IF;
  RETURN NEW;
END $$;
SET client_min_messages = warning; DROP TRIGGER IF EXISTS trg_room_status_sync ON booking; SET client_min_messages = notice;
CREATE TRIGGER trg_room_status_sync AFTER UPDATE OF booking_status ON booking
  FOR EACH ROW WHEN (OLD.booking_status IS DISTINCT FROM NEW.booking_status)
  EXECUTE FUNCTION tf_room_status_sync();

\echo '=== 5c. trg_room_price_log: every monthly price change is written to room_price_log ==='
SET client_min_messages = warning;
CREATE TABLE IF NOT EXISTS room_price_log (
  log_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id     varchar(10)   NOT NULL REFERENCES room (room_id) ON UPDATE CASCADE ON DELETE CASCADE,
  old_price   numeric(12,0) NOT NULL,
  new_price   numeric(12,0) NOT NULL,
  changed_at  timestamptz   NOT NULL DEFAULT now()
);
SET client_min_messages = notice;
CREATE OR REPLACE FUNCTION tf_room_price_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO room_price_log (room_id, old_price, new_price) VALUES (NEW.room_id, OLD.monthly_price, NEW.monthly_price);
  RETURN NEW;
END $$;
SET client_min_messages = warning; DROP TRIGGER IF EXISTS trg_room_price_log ON room; SET client_min_messages = notice;
CREATE TRIGGER trg_room_price_log AFTER UPDATE OF monthly_price ON room
  FOR EACH ROW WHEN (OLD.monthly_price IS DISTINCT FROM NEW.monthly_price)
  EXECUTE FUNCTION tf_room_price_log();

\echo '=== 5d. All triggers on the realkost schema (two from 10_SQL_DDL.sql, three from this script) ==='
SELECT event_object_table AS table_name, trigger_name, action_timing AS timing,
       string_agg(event_manipulation, ' OR ' ORDER BY event_manipulation) AS events
FROM information_schema.triggers WHERE trigger_schema = 'realkost'
GROUP BY event_object_table, trigger_name, action_timing ORDER BY 1, 2;

-- =====================================================================
-- 3. STORED PROCEDURES
-- =====================================================================
\echo '=== 3a. sp_manage_facility(action, id, name, type): Create / Update / Delete facility ==='
CREATE OR REPLACE PROCEDURE sp_manage_facility(p_action text, p_id varchar, p_name varchar DEFAULT NULL, p_type varchar DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
  IF p_action = 'Create' THEN
    INSERT INTO facility (facility_id, facility_name, facility_type) VALUES (p_id, p_name, p_type);
  ELSIF p_action = 'Update' THEN
    UPDATE facility SET facility_name = COALESCE(p_name, facility_name), facility_type = COALESCE(p_type, facility_type)
    WHERE facility_id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Facility % does not exist', p_id; END IF;
  ELSIF p_action = 'Delete' THEN
    DELETE FROM facility WHERE facility_id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Facility % does not exist', p_id; END IF;
  ELSE
    RAISE EXCEPTION 'Unknown action %, use Create, Update or Delete', p_action;
  END IF;
  RAISE NOTICE 'sp_manage_facility: % % done', p_action, p_id;
END $$;

\echo '=== 3b. sp_manage_room(action, ...): Create / Update / Delete room ==='
CREATE OR REPLACE PROCEDURE sp_manage_room(p_action text, p_room varchar, p_house varchar DEFAULT NULL,
  p_number varchar DEFAULT NULL, p_price numeric DEFAULT NULL, p_min_months smallint DEFAULT NULL, p_status varchar DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
  IF p_action = 'Create' THEN
    INSERT INTO room (room_id, b_house_id, room_number, monthly_price, min_rent_months, room_status)
    VALUES (p_room, p_house, p_number, p_price, COALESCE(p_min_months, 1), COALESCE(p_status, 'Available'));
  ELSIF p_action = 'Update' THEN
    UPDATE room SET room_number     = COALESCE(p_number, room_number),
                    monthly_price   = COALESCE(p_price, monthly_price),
                    min_rent_months = COALESCE(p_min_months, min_rent_months),
                    room_status     = COALESCE(p_status, room_status)
    WHERE room_id = p_room;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room % does not exist', p_room; END IF;
  ELSIF p_action = 'Delete' THEN
    IF EXISTS (SELECT 1 FROM booking WHERE room_id = p_room) THEN
      RAISE EXCEPTION 'Room % has booking history and cannot be deleted; set its status to Unavailable instead', p_room;
    END IF;
    DELETE FROM room WHERE room_id = p_room;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room % does not exist', p_room; END IF;
  ELSE
    RAISE EXCEPTION 'Unknown action %, use Create, Update or Delete', p_action;
  END IF;
  RAISE NOTICE 'sp_manage_room: % % done', p_action, p_room;
END $$;

\echo '=== 3c. sp_create_booking(customer, room, start, months, OUT booking_id): validated rental request ==='
CREATE OR REPLACE PROCEDURE sp_create_booking(p_cust varchar, p_room varchar, p_start date, p_months int, INOUT p_booking_id varchar DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT fn_room_is_available(p_room, p_start, p_months) THEN
    RAISE EXCEPTION 'Room % is not available from % for % months', p_room, p_start, p_months;
  END IF;
  p_booking_id := fn_next_id('B', 'booking', 'booking_id');
  -- price_per_month is left NULL on purpose: trigger trg_booking_rules copies the current room price.
  INSERT INTO booking (booking_id, cust_id, room_id, booking_date, date_initiation, rent_duration, price_per_month, booking_status)
  VALUES (p_booking_id, p_cust, p_room, LEAST(current_date, p_start), p_start, p_months, NULL, 'Pending');
  RAISE NOTICE 'sp_create_booking: % created for % in room %', p_booking_id, p_cust, p_room;
END $$;

\echo '=== 3d. sp_pay_booking(booking, method): owner accepted -> payment Paid -> booking Confirmed ==='
CREATE OR REPLACE PROCEDURE sp_pay_booking(p_booking varchar, p_method varchar)
LANGUAGE plpgsql AS $$
DECLARE b record; v_pay varchar;
BEGIN
  SELECT booking_status, total_price INTO b FROM booking WHERE booking_id = p_booking FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking % does not exist', p_booking; END IF;
  IF b.booking_status <> 'AwaitingPayment' THEN
    RAISE EXCEPTION 'Booking % is %, only AwaitingPayment can be paid', p_booking, b.booking_status;
  END IF;
  SELECT payment_id INTO v_pay FROM payment WHERE booking_id = p_booking AND payment_status = 'Unpaid';
  IF v_pay IS NULL THEN
    v_pay := fn_next_id('P', 'payment', 'payment_id');
    INSERT INTO payment (payment_id, booking_id, order_id, payment_type, payment_total, payment_status)
    VALUES (v_pay, p_booking, 'RK-' || p_booking || '-' || v_pay, p_method, b.total_price, 'Unpaid');
  END IF;
  -- trigger payment_amount_check verifies the amount equals booking.total_price
  UPDATE payment SET payment_status = 'Paid', payment_type = p_method, paid_at = now()::timestamp(0) WHERE payment_id = v_pay;
  UPDATE booking SET booking_status = 'Confirmed' WHERE booking_id = p_booking;
  RAISE NOTICE 'sp_pay_booking: % paid with % (payment %)', p_booking, p_method, v_pay;
END $$;

-- =====================================================================
-- DEMONSTRATIONS (all inside transactions that are rolled back)
-- =====================================================================
\echo '=== DEMO 3a. Facility CRUD ==='
BEGIN;
CALL sp_manage_facility('Create', 'F018', 'Smart TV', 'Room');
CALL sp_manage_facility('Update', 'F018', 'Smart TV 32 inch', NULL);
SELECT * FROM facility WHERE facility_id = 'F018';
CALL sp_manage_facility('Delete', 'F018');
SELECT COUNT(*) AS f018_rows_after_delete FROM facility WHERE facility_id = 'F018';
ROLLBACK;

\echo '=== DEMO 3b + 5c. Room CRUD; the price update is logged by trg_room_price_log ==='
BEGIN;
CALL sp_manage_room('Create', 'R014', 'H006', 'A3', 1100000, 1::smallint);
CALL sp_manage_room('Update', 'R014', p_price => 1150000);
CALL sp_manage_room('Update', 'R002', p_price => 1000000);
SELECT room_id, b_house_id, room_number, monthly_price, room_status FROM room WHERE room_id IN ('R002', 'R014') ORDER BY room_id;
SELECT room_id, old_price, new_price FROM room_price_log ORDER BY log_id;
CALL sp_manage_room('Delete', 'R014');
DO $$ BEGIN
  CALL sp_manage_room('Delete', 'R001');
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
ROLLBACK;

\echo '=== DEMO 3c + 5a. New booking: price copied by the trigger; minimum-rental and availability rules ==='
BEGIN;
CALL sp_create_booking('C012', 'R008', DATE '2027-01-10', 2, NULL);
SELECT booking_id, cust_id, room_id, date_initiation, rent_duration, price_per_month, total_price, booking_status
FROM booking WHERE booking_id = 'B022';
DO $$ DECLARE v varchar; BEGIN
  CALL sp_create_booking('C012', 'R005', DATE '2027-03-01', 2, v);   -- R005 requires at least 6 months
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
DO $$ DECLARE v varchar; BEGIN
  CALL sp_create_booking('C012', 'R003', DATE '2027-04-01', 1, v);   -- R003 needs at least 3 months
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
DO $$ DECLARE v varchar; BEGIN
  CALL sp_create_booking('C012', 'R002', DATE '2027-02-01', 3, v);   -- overlaps B010 (2027-01-02 .. 2027-07-02)
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
ROLLBACK;

\echo '=== DEMO 3d. Paying B013 (AwaitingPayment, open QRIS payment P014) ==='
BEGIN;
CALL sp_pay_booking('B013', 'qris');
SELECT b.booking_id, b.booking_status, p.payment_id, p.payment_type, p.payment_total, p.payment_status, (p.paid_at IS NOT NULL) AS has_paid_at
FROM booking b JOIN payment p ON p.booking_id = b.booking_id WHERE b.booking_id = 'B013';
DO $$ BEGIN
  CALL sp_pay_booking('B015', 'qris');   -- still Pending: the owner has not accepted it yet
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
ROLLBACK;

\echo '=== DEMO 5b. Room status follows the booking status ==='
BEGIN;
SELECT room_id, room_status AS before FROM room WHERE room_id = 'R002';
UPDATE booking SET booking_status = 'Active' WHERE booking_id = 'B010';
SELECT room_id, room_status AS after_b010_active FROM room WHERE room_id = 'R002';
UPDATE booking SET booking_status = 'Completed' WHERE booking_id = 'B010';
SELECT room_id, room_status AS after_b010_completed FROM room WHERE room_id = 'R002';
ROLLBACK;

\echo '=== DEMO 5d. Existing triggers: wrong payment amount and premature review are rejected ==='
BEGIN;
DO $$ BEGIN
  UPDATE payment SET payment_status = 'Paid', paid_at = now(), payment_total = 3000000 WHERE payment_id = 'P014';
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
DO $$ BEGIN
  INSERT INTO review (booking_id, rating, comment, review_date) VALUES ('B004', 5, 'Nice room', DATE '2026-12-22');
EXCEPTION WHEN others THEN RAISE NOTICE 'Rejected as expected: %', SQLERRM;
END $$;
ROLLBACK;

\echo '=== CHECK. Sample data unchanged after all demonstrations ==='
SELECT (SELECT COUNT(*) FROM booking) AS bookings, (SELECT COUNT(*) FROM payment) AS payments,
       (SELECT COUNT(*) FROM facility) AS facilities, (SELECT COUNT(*) FROM room) AS rooms,
       (SELECT COUNT(*) FROM room_price_log) AS price_log_rows,
       (SELECT room_status FROM room WHERE room_id = 'R002') AS r002_status;
