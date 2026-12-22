-- M10 (DOWN) — mengembalikan skema ke M09. Data tagihan dan chat ikut terhapus.

DROP TABLE IF EXISTS chat_message;
DROP TABLE IF EXISTS conversation;
DROP FUNCTION IF EXISTS realkost_chat_message_before_insert();
DROP FUNCTION IF EXISTS realkost_chat_message_after_insert();
DROP FUNCTION IF EXISTS realkost_conversation_before_insert();
DROP FUNCTION IF EXISTS realkost_conversation_before_update();

DROP TRIGGER IF EXISTS booking_invoices ON booking;
DROP FUNCTION IF EXISTS realkost_booking_invoices();
DROP TRIGGER IF EXISTS payment_after_paid ON payment;
DROP FUNCTION IF EXISTS realkost_payment_after_paid();
DROP TRIGGER IF EXISTS payment_invoice_immutable ON payment;
DROP FUNCTION IF EXISTS realkost_payment_invoice_immutable();

CREATE OR REPLACE FUNCTION realkost_payment_before_insert() RETURNS trigger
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

ALTER TABLE payment DROP COLUMN IF EXISTS invoice_id;
SELECT set_config('realkost.allow_purge', 'on', true);
DROP TABLE IF EXISTS rent_invoice;
DROP FUNCTION IF EXISTS realkost_backfill_invoices();
DROP FUNCTION IF EXISTS realkost_create_invoices(varchar, numeric);
DROP FUNCTION IF EXISTS realkost_rent_invoice_before_update();
DROP FUNCTION IF EXISTS realkost_commission_rate();
DROP TABLE IF EXISTS platform_setting;
DROP FUNCTION IF EXISTS realkost_platform_setting_before_write();
ALTER TABLE boardinghouse DROP CONSTRAINT IF EXISTS boardinghouse_deposit_chk, DROP COLUMN IF EXISTS deposit_amount;
