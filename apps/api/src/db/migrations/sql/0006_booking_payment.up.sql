-- =====================================================================
-- M06 (UP) — Sistem booking & fondasi pembayaran
-- Status: diterapkan otomatis (mode eksekusi otonom), lihat docs/decisions/0003-listing-booking-pembayaran.md.
-- Syarat: M05 (aktor, audit, status kamar).
--
-- Alur booking:
--   Pending (diajukan penyewa) ──owner terima──▶ AwaitingPayment (batas bayar 24 jam)
--      │                                             │ pembayaran terverifikasi (webhook)
--      ├─owner tolak──▶ Rejected                     ▼
--      ├─penyewa batal─▶ Cancelled               Confirmed ──tanggal mulai──▶ Active ──tanggal selesai──▶ Completed
--      └─48 jam tanpa jawaban / tanggal lewat ─▶ Expired
--   AwaitingPayment: penyewa batal ─▶ Cancelled, lewat batas bayar ─▶ Expired.
--   Pembatalan setelah bayar BELUM tersedia: kebijakan refund belum disetujui.
--
-- Jaminan dari database:
--   - Tidak ada dua booking yang menahan kamar yang sama pada tanggal yang beririsan
--     (EXCLUDE USING gist pada AwaitingPayment, Confirmed, Active).
--   - Harga, tanggal selesai, dan tanggal booking DIHITUNG database dari harga kamar, bukan dari klien.
--   - Data inti booking tidak bisa diubah setelah dibuat; status hanya bisa berpindah lewat transisi sah
--     oleh aktor yang berhak; riwayat status tercatat di booking_event (append-only).
--   - Booking hanya bisa Confirmed bila ada pembayaran Paid dengan nominal yang sama.
--
-- Data yang ada: 12 booking lama tetap. Setiap booking lama mendapat satu event 'legacy_import'.
-- Pembayaran lama ditandai provider = 'legacy'.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------
-- 1. Booking
-- ---------------------------------------------------------------------
ALTER TABLE booking
  ADD COLUMN price_per_month   numeric(12, 2),
  ADD COLUMN request_note      text,
  ADD COLUMN decided_at        timestamptz,
  ADD COLUMN decision_note     text,
  ADD COLUMN payment_due_at    timestamptz,
  ADD COLUMN cancelled_at      timestamptz,
  ADD COLUMN cancel_reason     text,
  ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();

UPDATE booking SET price_per_month = round(total_price / rent_duration, 2), status_changed_at = updated_at;
-- Bila M06 pernah di-rollback lalu dijalankan ulang, status baru bisa sudah ada tanpa kolom pendukungnya.
UPDATE booking SET decision_note = 'Alasan tidak tercatat (data sebelum migrasi ulang M06).'
WHERE booking_status = 'Rejected';
UPDATE booking SET payment_due_at = updated_at + interval '24 hours'
WHERE booking_status = 'AwaitingPayment';

ALTER TABLE booking
  ALTER COLUMN booking_status  SET NOT NULL,
  ALTER COLUMN booking_date    SET NOT NULL,
  ALTER COLUMN date_initiation SET NOT NULL,
  ALTER COLUMN rent_duration   SET NOT NULL,
  ALTER COLUMN end_date        SET NOT NULL,
  ALTER COLUMN total_price     SET NOT NULL,
  ALTER COLUMN price_per_month SET NOT NULL,
  ADD CONSTRAINT booking_status_chk CHECK (booking_status IN
    ('Pending', 'AwaitingPayment', 'Confirmed', 'Active', 'Completed', 'Rejected', 'Cancelled', 'Expired')),
  ADD CONSTRAINT booking_duration_chk CHECK (rent_duration BETWEEN 1 AND 36),
  ADD CONSTRAINT booking_end_date_chk CHECK (end_date = (date_initiation + rent_duration * interval '1 month')::date),
  ADD CONSTRAINT booking_price_chk    CHECK (total_price > 0 AND price_per_month > 0
                                             AND total_price = price_per_month * rent_duration),
  ADD CONSTRAINT booking_due_chk      CHECK (booking_status <> 'AwaitingPayment' OR payment_due_at IS NOT NULL),
  ADD CONSTRAINT booking_reject_chk   CHECK (booking_status <> 'Rejected' OR coalesce(length(btrim(decision_note)), 0) >= 5),
  ADD CONSTRAINT booking_note_len_chk CHECK (request_note IS NULL OR length(request_note) <= 500),
  ADD CONSTRAINT booking_decision_len_chk CHECK (decision_note IS NULL OR length(decision_note) <= 500),
  ADD CONSTRAINT booking_cancel_len_chk   CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  -- Anti double-booking: kamar yang sama tidak boleh ditahan dua booking pada tanggal yang beririsan.
  ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist
    (room_id WITH =, daterange(date_initiation, end_date, '[)') WITH &&)
    WHERE (booking_status IN ('AwaitingPayment', 'Confirmed', 'Active'));

-- Satu permintaan terbuka per penyewa per kamar.
CREATE UNIQUE INDEX booking_one_open_per_room_uq ON booking (cust_id, room_id)
  WHERE booking_status IN ('Pending', 'AwaitingPayment');
CREATE INDEX booking_due_idx    ON booking (payment_due_at) WHERE booking_status = 'AwaitingPayment';
CREATE INDEX booking_status_idx ON booking (booking_status, room_id);

-- ---- Booking baru: hanya oleh penyewa, untuk kamar yang benar-benar bisa dipesan. Nilai uang dihitung di sini.
CREATE FUNCTION realkost_booking_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
  r record;
  open_count integer;
BEGIN
  IF actor = 'customer' THEN
    IF realkost_actor_id() IS DISTINCT FROM NEW.cust_id THEN
      RAISE EXCEPTION 'Booking hanya bisa dibuat atas nama sendiri.' USING ERRCODE = 'P0001';
    END IF;
  ELSIF actor <> 'system' THEN
    RAISE EXCEPTION 'Booking hanya bisa dibuat oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.booking_status IS DISTINCT FROM 'Pending' THEN
    RAISE EXCEPTION 'Booking baru harus berstatus Pending.' USING ERRCODE = 'P0001';
  END IF;

  -- Kunci baris kamar agar status kamar tidak berubah di tengah pengajuan.
  SELECT rm.room_status, rm.deleted_at AS room_deleted, rm.monthly_price, rm.min_rent_months,
         h.listing_status, h.deleted_at AS house_deleted, o.account_status AS owner_status, o.deleted_at AS owner_deleted
    INTO r
  FROM room rm
  JOIN boardinghouse h ON h.b_house_id = rm.b_house_id
  JOIN owner o ON o.owner_id = h.owner_id
  WHERE rm.room_id = NEW.room_id
  FOR SHARE OF rm;

  IF NOT FOUND OR r.room_deleted IS NOT NULL OR r.house_deleted IS NOT NULL
     OR r.listing_status <> 'approved' OR r.owner_status <> 'Active' OR r.owner_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'Kamar ini tidak tersedia untuk dipesan.' USING ERRCODE = 'P0001';
  END IF;
  IF r.room_status <> 'Available' THEN
    RAISE EXCEPTION 'Kamar ini sedang tidak tersedia.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM customer WHERE cust_id = NEW.cust_id AND account_status = 'Active' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Akun penyewa tidak aktif.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.date_initiation < current_date OR NEW.date_initiation > current_date + 180 THEN
    RAISE EXCEPTION 'Tanggal mulai harus antara hari ini dan 180 hari ke depan.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.rent_duration < r.min_rent_months THEN
    RAISE EXCEPTION 'Durasi sewa minimal kamar ini % bulan.', r.min_rent_months USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO open_count FROM booking
  WHERE cust_id = NEW.cust_id AND booking_status IN ('Pending', 'AwaitingPayment');
  IF open_count >= 3 THEN
    RAISE EXCEPTION 'Maksimal 3 pengajuan booking yang masih berjalan.' USING ERRCODE = 'P0001';
  END IF;

  -- Nilai yang tidak boleh ditentukan klien.
  NEW.booking_date      := current_date;
  NEW.end_date          := (NEW.date_initiation + NEW.rent_duration * interval '1 month')::date;
  NEW.price_per_month   := r.monthly_price;
  NEW.total_price       := r.monthly_price * NEW.rent_duration;
  NEW.decided_at        := NULL;
  NEW.decision_note     := NULL;
  NEW.payment_due_at    := NULL;
  NEW.cancelled_at      := NULL;
  NEW.cancel_reason     := NULL;
  NEW.status_changed_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER booking_before_insert_rules BEFORE INSERT ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_booking_before_insert();

-- ---- Perubahan booking: data inti beku, status hanya lewat transisi sah.
CREATE FUNCTION realkost_booking_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
  actor_id text := realkost_actor_id();
  owner_of_room text;
  ok boolean;
BEGIN
  IF NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.cust_id IS DISTINCT FROM OLD.cust_id
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date OR NEW.date_initiation IS DISTINCT FROM OLD.date_initiation
     OR NEW.rent_duration IS DISTINCT FROM OLD.rent_duration OR NEW.end_date IS DISTINCT FROM OLD.end_date
     OR NEW.total_price IS DISTINCT FROM OLD.total_price OR NEW.price_per_month IS DISTINCT FROM OLD.price_per_month
     OR NEW.request_note IS DISTINCT FROM OLD.request_note OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Data inti booking tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.booking_status = OLD.booking_status THEN
    IF NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decision_note IS DISTINCT FROM OLD.decision_note
       OR NEW.payment_due_at IS DISTINCT FROM OLD.payment_due_at OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
       OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason OR NEW.status_changed_at IS DISTINCT FROM OLD.status_changed_at THEN
      RAISE EXCEPTION 'Data booking hanya berubah bersama perubahan status.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  SELECT h.owner_id INTO owner_of_room
  FROM room r JOIN boardinghouse h ON h.b_house_id = r.b_house_id WHERE r.room_id = NEW.room_id;

  ok := CASE
    WHEN OLD.booking_status = 'Pending' AND NEW.booking_status IN ('AwaitingPayment', 'Rejected') THEN
      (actor = 'owner' AND actor_id = owner_of_room) OR actor = 'system'
      OR (actor = 'admin' AND NEW.booking_status = 'Rejected')
    WHEN OLD.booking_status IN ('Pending', 'AwaitingPayment') AND NEW.booking_status = 'Cancelled' THEN
      (actor = 'customer' AND actor_id = NEW.cust_id) OR actor IN ('admin', 'system')
    WHEN OLD.booking_status IN ('Pending', 'AwaitingPayment') AND NEW.booking_status = 'Expired' THEN actor = 'system'
    WHEN OLD.booking_status = 'AwaitingPayment' AND NEW.booking_status = 'Confirmed' THEN actor = 'system'
    WHEN OLD.booking_status = 'Confirmed' AND NEW.booking_status = 'Active' THEN actor = 'system'
    WHEN OLD.booking_status = 'Active' AND NEW.booking_status = 'Completed' THEN actor = 'system'
    ELSE false
  END;
  IF NOT ok THEN
    RAISE EXCEPTION 'Perubahan status booking % → % tidak diizinkan untuk %.',
      OLD.booking_status, NEW.booking_status, actor USING ERRCODE = 'P0001';
  END IF;

  IF NEW.booking_status = 'Confirmed' AND NOT EXISTS (
       SELECT 1 FROM payment p WHERE p.booking_id = NEW.booking_id AND p.payment_status = 'Paid'
         AND p.payment_total = NEW.total_price) THEN
    RAISE EXCEPTION 'Booking hanya bisa dikonfirmasi setelah pembayaran lunas terverifikasi.' USING ERRCODE = 'P0001';
  END IF;

  NEW.status_changed_at := now();
  CASE NEW.booking_status
    WHEN 'AwaitingPayment' THEN
      NEW.decided_at := now();
      NEW.payment_due_at := now() + interval '24 hours';
    WHEN 'Rejected' THEN
      NEW.decided_at := now();
    WHEN 'Cancelled' THEN
      NEW.cancelled_at := now();
    ELSE NULL;
  END CASE;
  RETURN NEW;
END
$$;

CREATE TRIGGER booking_before_update_rules BEFORE UPDATE ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_booking_before_update();

-- Booking tidak pernah dihapus (kecuali pembersihan data uji dengan realkost.allow_purge).
CREATE TRIGGER booking_block_delete BEFORE DELETE ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();
CREATE TRIGGER booking_block_truncate BEFORE TRUNCATE ON booking
  FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();

-- ---- Riwayat status (append-only)
CREATE TABLE booking_event (
  event_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id  varchar(10) NOT NULL,
  from_status varchar(20),
  to_status   varchar(20) NOT NULL,
  actor_type  varchar(10) NOT NULL,
  actor_id    varchar(10),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_event_booking_fk FOREIGN KEY (booking_id)
    REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX booking_event_booking_idx ON booking_event (booking_id, created_at);

CREATE TRIGGER booking_event_append_only BEFORE UPDATE OR DELETE ON booking_event
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();
CREATE TRIGGER booking_event_block_truncate BEFORE TRUNCATE ON booking_event
  FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();

INSERT INTO booking_event (booking_id, from_status, to_status, actor_type, note, created_at)
SELECT booking_id, NULL, booking_status, 'system', 'legacy_import', created_at FROM booking;

CREATE FUNCTION realkost_booking_after_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t text := realkost_actor_type();
BEGIN
  IF TG_OP = 'INSERT' OR NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    INSERT INTO booking_event (booking_id, from_status, to_status, actor_type, actor_id, note)
    VALUES (NEW.booking_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.booking_status END, NEW.booking_status,
            t, CASE WHEN t IN ('system', 'unknown') THEN NULL ELSE realkost_actor_id() END,
            CASE NEW.booking_status WHEN 'Rejected' THEN NEW.decision_note WHEN 'Cancelled' THEN NEW.cancel_reason END);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    -- Kamar ditempati selama booking aktif.
    IF NEW.booking_status = 'Active' THEN
      UPDATE room SET room_status = 'Occupied' WHERE room_id = NEW.room_id AND room_status <> 'Occupied';
    ELSIF NEW.booking_status = 'Completed' THEN
      UPDATE room SET room_status = 'Available'
      WHERE room_id = NEW.room_id AND room_status = 'Occupied'
        AND NOT EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id AND b.booking_id <> NEW.booking_id
                          AND b.booking_status = 'Active');
    ELSIF NEW.booking_status = 'Confirmed' THEN
      -- Kamar sudah pasti dipesan: permintaan lain yang tanggalnya beririsan otomatis ditolak.
      UPDATE booking SET booking_status = 'Rejected',
                         decision_note = 'Kamar sudah dipesan penyewa lain untuk tanggal tersebut.'
      WHERE room_id = NEW.room_id AND booking_status = 'Pending' AND booking_id <> NEW.booking_id
        AND daterange(date_initiation, end_date, '[)') && daterange(NEW.date_initiation, NEW.end_date, '[)');
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER booking_after_change AFTER INSERT OR UPDATE ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_booking_after_change();

-- ---------------------------------------------------------------------
-- 2. Konsistensi status kamar dengan booking
-- ---------------------------------------------------------------------
CREATE FUNCTION realkost_room_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.b_house_id IS DISTINCT FROM OLD.b_house_id THEN
    RAISE EXCEPTION 'Kamar tidak bisa dipindah ke kos lain.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.room_status IS DISTINCT FROM OLD.room_status AND NEW.room_status <> 'Occupied'
     AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id AND b.booking_status = 'Active') THEN
    RAISE EXCEPTION 'Kamar masih ditempati penyewa dengan booking aktif.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.room_status IS DISTINCT FROM OLD.room_status AND NEW.room_status = 'Unavailable'
     AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id
                   AND b.booking_status IN ('AwaitingPayment', 'Confirmed')) THEN
    RAISE EXCEPTION 'Kamar punya booking yang sudah diterima. Selesaikan dulu sebelum menutup kamar.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id
                   AND b.booking_status IN ('Pending', 'AwaitingPayment', 'Confirmed', 'Active')) THEN
    RAISE EXCEPTION 'Kamar masih punya booking yang berjalan.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER room_before_update_rules BEFORE UPDATE ON room
  FOR EACH ROW EXECUTE FUNCTION realkost_room_before_update();

-- ---------------------------------------------------------------------
-- 3. Pembayaran
-- ---------------------------------------------------------------------
ALTER TABLE payment
  ADD COLUMN provider                varchar(20) NOT NULL DEFAULT 'legacy',
  ADD COLUMN order_id                varchar(64),
  ADD COLUMN provider_transaction_id varchar(100),
  ADD COLUMN provider_status         varchar(30),
  ADD COLUMN fraud_status            varchar(20),
  ADD COLUMN payment_type            varchar(40),
  ADD COLUMN snap_token              varchar(200),
  ADD COLUMN redirect_url            text,
  ADD COLUMN expires_at              timestamptz,
  ADD COLUMN paid_at                 timestamptz;

UPDATE payment SET paid_at = payment_date::timestamptz WHERE payment_status = 'Paid' AND payment_date IS NOT NULL;
-- Setelah data lama ditandai, provider baru wajib disebut eksplisit.
ALTER TABLE payment ALTER COLUMN provider DROP DEFAULT;

ALTER TABLE payment
  ALTER COLUMN payment_status SET NOT NULL,
  ALTER COLUMN payment_total  SET NOT NULL,
  ADD CONSTRAINT payment_status_chk   CHECK (payment_status IN ('Unpaid', 'Paid', 'Failed', 'Expired', 'Cancelled', 'Refunded')),
  ADD CONSTRAINT payment_provider_chk CHECK (provider IN ('legacy', 'midtrans')),
  ADD CONSTRAINT payment_total_chk    CHECK (payment_total > 0),
  ADD CONSTRAINT payment_order_chk    CHECK (provider = 'legacy' OR order_id IS NOT NULL),
  ADD CONSTRAINT payment_paid_chk     CHECK (payment_status <> 'Paid' OR paid_at IS NOT NULL OR provider = 'legacy');

CREATE UNIQUE INDEX payment_order_id_uq    ON payment (order_id) WHERE order_id IS NOT NULL;
-- Satu tagihan terbuka per booking. Pembayaran Paid TIDAK dibatasi unik: bila penyedia melunasi dua order,
-- uang yang diterima tetap harus tercatat (ditandai untuk ditangani manual).
CREATE UNIQUE INDEX payment_one_open_uq    ON payment (booking_id) WHERE payment_status = 'Unpaid' AND provider <> 'legacy';

CREATE FUNCTION realkost_payment_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b record;
BEGIN
  IF NEW.provider = 'legacy' THEN
    RAISE EXCEPTION 'Pembayaran baru harus melalui penyedia pembayaran.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.payment_status <> 'Unpaid' THEN
    RAISE EXCEPTION 'Pembayaran baru harus berstatus Unpaid.' USING ERRCODE = 'P0001';
  END IF;
  SELECT booking_status, total_price, cust_id, payment_due_at INTO b FROM booking WHERE booking_id = NEW.booking_id FOR SHARE;
  IF NOT FOUND OR b.booking_status <> 'AwaitingPayment' OR b.payment_due_at <= now() THEN
    RAISE EXCEPTION 'Booking ini tidak sedang menunggu pembayaran.' USING ERRCODE = 'P0001';
  END IF;
  IF realkost_actor_type() = 'customer' AND realkost_actor_id() IS DISTINCT FROM b.cust_id THEN
    RAISE EXCEPTION 'Pembayaran hanya untuk booking sendiri.' USING ERRCODE = 'P0001';
  ELSIF realkost_actor_type() NOT IN ('customer', 'system') THEN
    RAISE EXCEPTION 'Pembayaran hanya dibuat oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;
  -- Nominal selalu dari booking, bukan dari klien.
  NEW.payment_total := b.total_price;
  NEW.paid_at := NULL;
  RETURN NEW;
END
$$;

CREATE TRIGGER payment_before_insert BEFORE INSERT ON payment
  FOR EACH ROW EXECUTE FUNCTION realkost_payment_before_insert();

CREATE FUNCTION realkost_payment_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
BEGIN
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.payment_total IS DISTINCT FROM OLD.payment_total
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR (OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id) THEN
    RAISE EXCEPTION 'Data inti pembayaran tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
    IF NOT (
         (OLD.payment_status = 'Unpaid' AND NEW.payment_status IN ('Paid', 'Failed', 'Expired') AND actor = 'system')
      OR (OLD.payment_status = 'Unpaid' AND NEW.payment_status = 'Cancelled' AND actor IN ('system', 'customer'))
      OR (OLD.payment_status = 'Paid'   AND NEW.payment_status = 'Refunded' AND actor = 'system')
    ) THEN
      RAISE EXCEPTION 'Perubahan status pembayaran % → % tidak diizinkan untuk %.',
        OLD.payment_status, NEW.payment_status, actor USING ERRCODE = 'P0001';
    END IF;
    IF NEW.payment_status = 'Paid' THEN
      NEW.paid_at := coalesce(NEW.paid_at, now());
      NEW.payment_date := coalesce(NEW.payment_date, current_date);
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER payment_before_update BEFORE UPDATE ON payment
  FOR EACH ROW EXECUTE FUNCTION realkost_payment_before_update();

CREATE TRIGGER payment_block_delete BEFORE DELETE ON payment
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();
CREATE TRIGGER payment_block_truncate BEFORE TRUNCATE ON payment
  FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();

-- Notifikasi dari penyedia pembayaran: semua dicatat (termasuk yang ditolak) untuk jejak audit & idempotensi.
CREATE TABLE payment_notification (
  notification_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider           varchar(20) NOT NULL,
  order_id           varchar(64),
  transaction_id     varchar(100),
  transaction_status varchar(30),
  status_code        varchar(5),
  gross_amount       varchar(30),
  signature_valid    boolean NOT NULL,
  outcome            varchar(30) NOT NULL,
  payload            jsonb NOT NULL,
  received_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_notification_outcome_chk CHECK
    (outcome IN ('applied', 'duplicate', 'ignored', 'rejected_signature', 'rejected_amount', 'unknown_order', 'error'))
);
CREATE INDEX payment_notification_order_idx ON payment_notification (order_id, received_at);

CREATE TRIGGER payment_notification_append_only BEFORE UPDATE OR DELETE ON payment_notification
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();

-- ---------------------------------------------------------------------
-- 4. Perpindahan status otomatis berdasarkan waktu (dipanggil penjadwal aplikasi tiap menit)
-- ---------------------------------------------------------------------
CREATE FUNCTION realkost_advance_bookings()
RETURNS TABLE (expired_requests integer, expired_payments integer, activated integer, completed integer)
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('realkost.actor_type', 'system', true);
  PERFORM set_config('realkost.actor_id', '', true);

  UPDATE booking SET booking_status = 'Expired'
  WHERE booking_status = 'Pending' AND (created_at < now() - interval '48 hours' OR date_initiation < current_date);
  GET DIAGNOSTICS expired_requests = ROW_COUNT;

  UPDATE booking SET booking_status = 'Expired'
  WHERE booking_status = 'AwaitingPayment' AND payment_due_at <= now();
  GET DIAGNOSTICS expired_payments = ROW_COUNT;

  -- Tagihan yang belum dibayar ikut ditutup.
  UPDATE payment p SET payment_status = 'Expired'
  FROM booking b
  WHERE b.booking_id = p.booking_id AND p.payment_status = 'Unpaid' AND b.booking_status IN ('Expired', 'Cancelled', 'Rejected');

  UPDATE booking SET booking_status = 'Active'
  WHERE booking_status = 'Confirmed' AND date_initiation <= current_date;
  GET DIAGNOSTICS activated = ROW_COUNT;

  UPDATE booking SET booking_status = 'Completed'
  WHERE booking_status = 'Active' AND end_date <= current_date;
  GET DIAGNOSTICS completed = ROW_COUNT;

  RETURN NEXT;
END
$$;
