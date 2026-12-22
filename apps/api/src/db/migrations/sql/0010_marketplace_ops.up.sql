-- =====================================================================
-- M10 (UP) — Operasional marketplace: tagihan bulanan, komisi, chat.
-- Rancangan: docs/superpowers/specs/2026-12-18-realkost-v2-design.md
--
-- Jaminan dari database:
--   - Setiap booking yang diterima pemilik punya satu tagihan per bulan (rent_invoice).
--     Bulan 1 = sewa + deposit kos, jatuh tempo = batas bayar booking; bulan k jatuh tempo di awal periodenya.
--   - Pembayaran baru selalu melunasi tagihan terbuka TERTUA; nominal diambil dari tagihan, bukan dari klien.
--   - Booking dikonfirmasi setelah tagihan bulan 1 lunas (atau, untuk data lama, pembayaran penuh).
--   - Komisi platform dibekukan di tagihan saat lunas, hanya atas sewa (bukan deposit).
--     Persentasenya diatur Super Admin; NULL = belum diatur, tidak ada komisi yang dihitung.
--   - "Terlambat" tidak disimpan: Unpaid dan due_date < hari ini (Asia/Jakarta).
--   - Satu percakapan per (kos, penyewa); pesan append-only.
-- Data lama: booking yang sudah dibayar penuh dipecah menjadi tagihan bulanan berstatus Paid
-- (jumlahnya sama persis dengan total booking, tanpa komisi karena komisi belum pernah diatur).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Deposit kos
-- ---------------------------------------------------------------------
ALTER TABLE boardinghouse
  ADD COLUMN deposit_amount numeric(12, 2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT boardinghouse_deposit_chk CHECK (deposit_amount >= 0 AND deposit_amount <= 100000000);

-- ---------------------------------------------------------------------
-- 2. Pengaturan platform
-- ---------------------------------------------------------------------
CREATE TABLE platform_setting (
  setting_key   varchar(60) PRIMARY KEY,
  setting_value jsonb,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    varchar(10)
);
INSERT INTO platform_setting (setting_key, setting_value) VALUES ('commission_rate_percent', 'null'::jsonb);

CREATE FUNCTION realkost_platform_setting_before_write() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.setting_key = 'commission_rate_percent' AND jsonb_typeof(NEW.setting_value) <> 'null' THEN
    IF jsonb_typeof(NEW.setting_value) <> 'number'
       OR (NEW.setting_value #>> '{}')::numeric < 0 OR (NEW.setting_value #>> '{}')::numeric > 50 THEN
      RAISE EXCEPTION 'Persentase komisi harus angka 0–50.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER platform_setting_before_write BEFORE INSERT OR UPDATE ON platform_setting
  FOR EACH ROW EXECUTE FUNCTION realkost_platform_setting_before_write();

CREATE FUNCTION realkost_commission_rate() RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN jsonb_typeof(setting_value) = 'number' THEN (setting_value #>> '{}')::numeric END
  FROM platform_setting WHERE setting_key = 'commission_rate_percent'
$$;

-- ---------------------------------------------------------------------
-- 3. Tagihan bulanan
-- ---------------------------------------------------------------------
CREATE TABLE rent_invoice (
  invoice_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id        varchar(10) NOT NULL REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  period_no         smallint NOT NULL CHECK (period_no BETWEEN 1 AND 36),
  period_start      date NOT NULL,
  period_end        date NOT NULL,
  due_date          date NOT NULL,
  rent_amount       numeric(12, 2) NOT NULL CHECK (rent_amount > 0),
  deposit_amount    numeric(12, 2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  amount            numeric(12, 2) GENERATED ALWAYS AS (rent_amount + deposit_amount) STORED,
  invoice_status    varchar(10) NOT NULL DEFAULT 'Unpaid' CHECK (invoice_status IN ('Unpaid', 'Paid', 'Void')),
  paid_at           timestamptz,
  payment_id        varchar(10) REFERENCES payment (payment_id) ON UPDATE CASCADE ON DELETE SET NULL,
  commission_rate   numeric(5, 2),
  commission_amount numeric(12, 2),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rent_invoice_period_uq UNIQUE (booking_id, period_no),
  CONSTRAINT rent_invoice_period_chk CHECK (period_end > period_start),
  CONSTRAINT rent_invoice_deposit_first_chk CHECK (deposit_amount = 0 OR period_no = 1),
  CONSTRAINT rent_invoice_paid_chk CHECK ((invoice_status = 'Paid') = (paid_at IS NOT NULL)),
  CONSTRAINT rent_invoice_commission_chk CHECK ((commission_rate IS NULL) = (commission_amount IS NULL)
    AND (commission_rate IS NULL OR invoice_status = 'Paid'))
);
CREATE INDEX rent_invoice_open_idx ON rent_invoice (booking_id, period_no) WHERE invoice_status = 'Unpaid';
CREATE INDEX rent_invoice_due_idx ON rent_invoice (due_date) WHERE invoice_status = 'Unpaid';
CREATE INDEX rent_invoice_paid_idx ON rent_invoice (paid_at) WHERE invoice_status = 'Paid';

COMMENT ON TABLE rent_invoice IS
  'Tagihan sewa per bulan. Terlambat = Unpaid dan due_date < hari ini (dihitung, tidak disimpan). Pembayaran simulasi bukan uang sungguhan.';

CREATE FUNCTION realkost_rent_invoice_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Pembersihan data uji (realkost.allow_purge) boleh mengosongkan rujukan pembayaran.
  IF current_setting('realkost.allow_purge', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.period_no IS DISTINCT FROM OLD.period_no
     OR NEW.period_start IS DISTINCT FROM OLD.period_start OR NEW.period_end IS DISTINCT FROM OLD.period_end
     OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.rent_amount IS DISTINCT FROM OLD.rent_amount
     OR NEW.deposit_amount IS DISTINCT FROM OLD.deposit_amount OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Data inti tagihan tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.invoice_status IS DISTINCT FROM OLD.invoice_status THEN
    IF NOT ((OLD.invoice_status = 'Unpaid' AND NEW.invoice_status = 'Paid' AND realkost_actor_type() = 'system')
         OR (OLD.invoice_status = 'Unpaid' AND NEW.invoice_status = 'Void')) THEN
      RAISE EXCEPTION 'Perubahan status tagihan % → % tidak diizinkan.', OLD.invoice_status, NEW.invoice_status
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.commission_rate IS DISTINCT FROM OLD.commission_rate OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount THEN
    RAISE EXCEPTION 'Data pelunasan tagihan tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER rent_invoice_before_update BEFORE UPDATE ON rent_invoice
  FOR EACH ROW EXECUTE FUNCTION realkost_rent_invoice_before_update();
CREATE TRIGGER rent_invoice_block_delete BEFORE DELETE ON rent_invoice
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();
CREATE TRIGGER rent_invoice_block_truncate BEFORE TRUNCATE ON rent_invoice
  FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();

-- Membuat tagihan 1..n untuk sebuah booking (dipakai trigger dan backfill).
CREATE FUNCTION realkost_create_invoices(p_booking_id varchar, p_deposit numeric) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  b record;
  per_month numeric(12, 2);
  k int;
BEGIN
  SELECT * INTO b FROM booking WHERE booking_id = p_booking_id;
  IF EXISTS (SELECT 1 FROM rent_invoice WHERE booking_id = p_booking_id) THEN
    RETURN;
  END IF;
  per_month := coalesce(b.price_per_month, round(b.total_price / b.rent_duration, 2));
  FOR k IN 1..b.rent_duration LOOP
    INSERT INTO rent_invoice (booking_id, period_no, period_start, period_end, due_date, rent_amount, deposit_amount)
    VALUES (
      b.booking_id, k,
      (b.date_initiation + make_interval(months => k - 1))::date,
      (b.date_initiation + make_interval(months => k))::date,
      CASE WHEN k = 1
        THEN coalesce((b.payment_due_at AT TIME ZONE 'Asia/Jakarta')::date, b.date_initiation)
        ELSE (b.date_initiation + make_interval(months => k - 1))::date END,
      -- Bulan terakhir menyerap selisih pembulatan agar jumlahnya = total booking.
      CASE WHEN k = b.rent_duration THEN b.total_price - per_month * (b.rent_duration - 1) ELSE per_month END,
      CASE WHEN k = 1 THEN p_deposit ELSE 0 END);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------
-- 4. Pembayaran terhubung ke tagihan
-- ---------------------------------------------------------------------
ALTER TABLE payment ADD COLUMN invoice_id bigint REFERENCES rent_invoice (invoice_id) ON DELETE SET NULL;
CREATE INDEX payment_invoice_idx ON payment (invoice_id) WHERE invoice_id IS NOT NULL;

CREATE OR REPLACE FUNCTION realkost_payment_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b record;
  inv record;
BEGIN
  IF NEW.provider = 'legacy' THEN
    RAISE EXCEPTION 'Pembayaran baru harus melalui penyedia pembayaran.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.payment_status <> 'Unpaid' THEN
    RAISE EXCEPTION 'Pembayaran baru harus berstatus Unpaid.' USING ERRCODE = 'P0001';
  END IF;
  SELECT booking_status, total_price, cust_id, payment_due_at INTO b FROM booking WHERE booking_id = NEW.booking_id FOR SHARE;
  IF NOT FOUND
     OR NOT (b.booking_status IN ('Confirmed', 'Active', 'Completed')
             OR (b.booking_status = 'AwaitingPayment' AND b.payment_due_at > now())) THEN
    RAISE EXCEPTION 'Booking ini tidak sedang menunggu pembayaran.' USING ERRCODE = 'P0001';
  END IF;
  IF realkost_actor_type() = 'customer' AND realkost_actor_id() IS DISTINCT FROM b.cust_id THEN
    RAISE EXCEPTION 'Pembayaran hanya untuk booking sendiri.' USING ERRCODE = 'P0001';
  ELSIF realkost_actor_type() NOT IN ('customer', 'system') THEN
    RAISE EXCEPTION 'Pembayaran hanya dibuat oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;
  -- Nominal selalu dari tagihan terbuka tertua, bukan dari klien.
  SELECT invoice_id, amount INTO inv FROM rent_invoice
  WHERE booking_id = NEW.booking_id AND invoice_status = 'Unpaid'
  ORDER BY period_no LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tidak ada tagihan yang perlu dibayar untuk booking ini.' USING ERRCODE = 'P0001';
  END IF;
  NEW.invoice_id := inv.invoice_id;
  NEW.payment_total := inv.amount;
  NEW.paid_at := NULL;
  RETURN NEW;
END
$$;

-- invoice_id ikut dibekukan setelah dibuat.
CREATE FUNCTION realkost_payment_invoice_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('realkost.allow_purge', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
    RAISE EXCEPTION 'Data inti pembayaran tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payment_invoice_immutable BEFORE UPDATE OF invoice_id ON payment
  FOR EACH ROW EXECUTE FUNCTION realkost_payment_invoice_immutable();

-- Pembayaran lunas → tagihannya lunas, komisi dibekukan dari pengaturan saat itu.
CREATE FUNCTION realkost_payment_after_paid() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rate numeric := realkost_commission_rate();
BEGIN
  IF NEW.payment_status = 'Paid' AND OLD.payment_status IS DISTINCT FROM 'Paid' THEN
    IF NEW.invoice_id IS NOT NULL THEN
      UPDATE rent_invoice SET invoice_status = 'Paid', paid_at = NEW.paid_at, payment_id = NEW.payment_id,
             commission_rate = rate, commission_amount = CASE WHEN rate IS NOT NULL THEN round(rent_amount * rate / 100, 2) END
      WHERE invoice_id = NEW.invoice_id AND invoice_status = 'Unpaid';
    ELSIF (SELECT coalesce(sum(amount), 0) FROM rent_invoice WHERE booking_id = NEW.booking_id AND invoice_status = 'Unpaid')
          = NEW.payment_total THEN
      -- Pembayaran yang dibuat sebelum M10 (nominal = total booking) melunasi semua tagihan terbuka.
      UPDATE rent_invoice SET invoice_status = 'Paid', paid_at = NEW.paid_at, payment_id = NEW.payment_id,
             commission_rate = rate, commission_amount = CASE WHEN rate IS NOT NULL THEN round(rent_amount * rate / 100, 2) END
      WHERE booking_id = NEW.booking_id AND invoice_status = 'Unpaid';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER payment_after_paid AFTER UPDATE OF payment_status ON payment
  FOR EACH ROW EXECUTE FUNCTION realkost_payment_after_paid();

-- ---------------------------------------------------------------------
-- 5. Booking: tagihan dibuat saat diterima, dibatalkan saat booking batal
-- ---------------------------------------------------------------------
CREATE FUNCTION realkost_booking_invoices() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  dep numeric(12, 2);
BEGIN
  IF NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    IF NEW.booking_status = 'AwaitingPayment' THEN
      SELECT h.deposit_amount INTO dep FROM room r JOIN boardinghouse h ON h.b_house_id = r.b_house_id
      WHERE r.room_id = NEW.room_id;
      PERFORM realkost_create_invoices(NEW.booking_id, coalesce(dep, 0));
    ELSIF NEW.booking_status IN ('Cancelled', 'Expired', 'Rejected') THEN
      UPDATE rent_invoice SET invoice_status = 'Void' WHERE booking_id = NEW.booking_id AND invoice_status = 'Unpaid';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER booking_invoices AFTER UPDATE OF booking_status ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_booking_invoices();

-- Konfirmasi: tagihan bulan 1 lunas (atau, untuk data lama, pembayaran penuh senilai total).
CREATE OR REPLACE FUNCTION realkost_booking_before_update() RETURNS trigger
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
       SELECT 1 FROM rent_invoice i WHERE i.booking_id = NEW.booking_id AND i.period_no = 1 AND i.invoice_status = 'Paid')
     AND NOT EXISTS (
       SELECT 1 FROM payment p WHERE p.booking_id = NEW.booking_id AND p.payment_status = 'Paid'
         AND p.payment_total = NEW.total_price AND p.invoice_id IS NULL) THEN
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

-- ---------------------------------------------------------------------
-- 6. Backfill booking lama
-- ---------------------------------------------------------------------
-- Dipakai juga oleh seed demo (data riwayat diimpor setelah migrasi, saat trigger dimatikan).
CREATE FUNCTION realkost_backfill_invoices() RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT booking_id FROM booking
           WHERE booking_status IN ('AwaitingPayment', 'Confirmed', 'Active', 'Completed') ORDER BY booking_id LOOP
    PERFORM realkost_create_invoices(r.booking_id, 0);
  END LOOP;
  -- Booking yang dibayar penuh (satu pembayaran Paid senilai total): semua bulannya lunas oleh pembayaran itu.
  UPDATE rent_invoice i
  SET invoice_status = 'Paid', payment_id = p.payment_id,
      paid_at = coalesce(p.paid_at, p.payment_date::timestamptz, p.created_at)
  FROM booking b
  JOIN LATERAL (
    SELECT payment_id, paid_at, payment_date, created_at FROM payment
    WHERE booking_id = b.booking_id AND payment_status = 'Paid' AND payment_total = b.total_price
    ORDER BY coalesce(paid_at, payment_date::timestamptz, created_at) LIMIT 1
  ) p ON true
  WHERE i.booking_id = b.booking_id AND i.invoice_status = 'Unpaid';
END
$$;

SELECT set_config('realkost.actor_type', 'system', true);
SELECT realkost_backfill_invoices();

-- ---------------------------------------------------------------------
-- 7. Chat penyewa ↔ pemilik
-- ---------------------------------------------------------------------
CREATE TABLE conversation (
  conversation_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  b_house_id            varchar(10) NOT NULL REFERENCES boardinghouse (b_house_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  cust_id               varchar(10) NOT NULL REFERENCES customer (cust_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  owner_id              varchar(10) NOT NULL,
  last_message_at       timestamptz,
  customer_last_read_at timestamptz,
  owner_last_read_at    timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversation_house_cust_uq UNIQUE (b_house_id, cust_id)
);
CREATE INDEX conversation_owner_idx ON conversation (owner_id, last_message_at DESC NULLS LAST);
CREATE INDEX conversation_cust_idx ON conversation (cust_id, last_message_at DESC NULLS LAST);

CREATE FUNCTION realkost_conversation_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF realkost_actor_type() NOT IN ('customer', 'system')
     OR (realkost_actor_type() = 'customer' AND realkost_actor_id() IS DISTINCT FROM NEW.cust_id) THEN
    RAISE EXCEPTION 'Percakapan dimulai oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;
  SELECT owner_id INTO NEW.owner_id FROM boardinghouse WHERE b_house_id = NEW.b_house_id;
  IF NEW.owner_id IS NULL THEN
    RAISE EXCEPTION 'Kos tidak ditemukan.' USING ERRCODE = 'P0001';
  END IF;
  NEW.last_message_at := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER conversation_before_insert BEFORE INSERT ON conversation
  FOR EACH ROW EXECUTE FUNCTION realkost_conversation_before_insert();

CREATE FUNCTION realkost_conversation_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.b_house_id IS DISTINCT FROM OLD.b_house_id OR NEW.cust_id IS DISTINCT FROM OLD.cust_id
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Peserta percakapan tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER conversation_before_update BEFORE UPDATE ON conversation
  FOR EACH ROW EXECUTE FUNCTION realkost_conversation_before_update();
CREATE TRIGGER conversation_block_delete BEFORE DELETE ON conversation
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();

CREATE TABLE chat_message (
  message_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id bigint NOT NULL REFERENCES conversation (conversation_id) ON DELETE CASCADE,
  sender_type     varchar(10) NOT NULL CHECK (sender_type IN ('customer', 'owner')),
  sender_id       varchar(10) NOT NULL,
  body            text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_message_conv_idx ON chat_message (conversation_id, message_id);

CREATE FUNCTION realkost_chat_message_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  c record;
BEGIN
  SELECT cust_id, owner_id INTO c FROM conversation WHERE conversation_id = NEW.conversation_id;
  IF NOT FOUND
     OR (NEW.sender_type = 'customer' AND NEW.sender_id IS DISTINCT FROM c.cust_id)
     OR (NEW.sender_type = 'owner' AND NEW.sender_id IS DISTINCT FROM c.owner_id)
     OR (realkost_actor_type() <> 'system'
         AND (realkost_actor_type() IS DISTINCT FROM NEW.sender_type OR realkost_actor_id() IS DISTINCT FROM NEW.sender_id)) THEN
    RAISE EXCEPTION 'Pesan hanya bisa dikirim oleh peserta percakapan.' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER chat_message_before_insert BEFORE INSERT ON chat_message
  FOR EACH ROW EXECUTE FUNCTION realkost_chat_message_before_insert();

CREATE FUNCTION realkost_chat_message_after_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE conversation SET last_message_at = NEW.created_at,
         customer_last_read_at = CASE WHEN NEW.sender_type = 'customer' THEN NEW.created_at ELSE customer_last_read_at END,
         owner_last_read_at = CASE WHEN NEW.sender_type = 'owner' THEN NEW.created_at ELSE owner_last_read_at END
  WHERE conversation_id = NEW.conversation_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER chat_message_after_insert AFTER INSERT ON chat_message
  FOR EACH ROW EXECUTE FUNCTION realkost_chat_message_after_insert();
CREATE TRIGGER chat_message_append_only BEFORE UPDATE OR DELETE ON chat_message
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();
