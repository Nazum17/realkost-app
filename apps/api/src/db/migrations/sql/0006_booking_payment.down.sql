-- =====================================================================
-- M06 (DOWN) — membatalkan sistem booking & fondasi pembayaran.
-- PERINGATAN: riwayat status (booking_event), catatan notifikasi pembayaran, dan kolom baru
-- booking/payment ikut hilang. Booking & pembayaran yang dibuat setelah M06 TIDAK dihapus,
-- tetapi statusnya bisa berisi nilai baru (AwaitingPayment, dst.). Ambil backup lebih dulu.
-- =====================================================================

DROP FUNCTION IF EXISTS realkost_advance_bookings();

DROP TABLE IF EXISTS payment_notification;
DROP TRIGGER IF EXISTS payment_block_truncate ON payment;
DROP TRIGGER IF EXISTS payment_block_delete ON payment;
DROP TRIGGER IF EXISTS payment_before_update ON payment;
DROP TRIGGER IF EXISTS payment_before_insert ON payment;
DROP FUNCTION IF EXISTS realkost_payment_before_update();
DROP FUNCTION IF EXISTS realkost_payment_before_insert();
DROP INDEX IF EXISTS payment_one_open_uq;
DROP INDEX IF EXISTS payment_order_id_uq;
ALTER TABLE payment
  DROP CONSTRAINT IF EXISTS payment_paid_chk,
  DROP CONSTRAINT IF EXISTS payment_order_chk,
  DROP CONSTRAINT IF EXISTS payment_total_chk,
  DROP CONSTRAINT IF EXISTS payment_provider_chk,
  DROP CONSTRAINT IF EXISTS payment_status_chk,
  ALTER COLUMN payment_status DROP NOT NULL,
  ALTER COLUMN payment_total DROP NOT NULL,
  DROP COLUMN IF EXISTS paid_at,
  DROP COLUMN IF EXISTS expires_at,
  DROP COLUMN IF EXISTS redirect_url,
  DROP COLUMN IF EXISTS snap_token,
  DROP COLUMN IF EXISTS payment_type,
  DROP COLUMN IF EXISTS fraud_status,
  DROP COLUMN IF EXISTS provider_status,
  DROP COLUMN IF EXISTS provider_transaction_id,
  DROP COLUMN IF EXISTS order_id,
  DROP COLUMN IF EXISTS provider;

DROP TRIGGER IF EXISTS room_before_update_rules ON room;
DROP FUNCTION IF EXISTS realkost_room_before_update();

DROP TRIGGER IF EXISTS booking_after_change ON booking;
DROP FUNCTION IF EXISTS realkost_booking_after_change();
DROP TABLE IF EXISTS booking_event;
DROP TRIGGER IF EXISTS booking_block_truncate ON booking;
DROP TRIGGER IF EXISTS booking_block_delete ON booking;
DROP TRIGGER IF EXISTS booking_before_update_rules ON booking;
DROP TRIGGER IF EXISTS booking_before_insert_rules ON booking;
DROP FUNCTION IF EXISTS realkost_booking_before_update();
DROP FUNCTION IF EXISTS realkost_booking_before_insert();
DROP INDEX IF EXISTS booking_status_idx;
DROP INDEX IF EXISTS booking_due_idx;
DROP INDEX IF EXISTS booking_one_open_per_room_uq;
ALTER TABLE booking
  DROP CONSTRAINT IF EXISTS booking_no_overlap,
  DROP CONSTRAINT IF EXISTS booking_cancel_len_chk,
  DROP CONSTRAINT IF EXISTS booking_decision_len_chk,
  DROP CONSTRAINT IF EXISTS booking_note_len_chk,
  DROP CONSTRAINT IF EXISTS booking_reject_chk,
  DROP CONSTRAINT IF EXISTS booking_due_chk,
  DROP CONSTRAINT IF EXISTS booking_price_chk,
  DROP CONSTRAINT IF EXISTS booking_end_date_chk,
  DROP CONSTRAINT IF EXISTS booking_duration_chk,
  DROP CONSTRAINT IF EXISTS booking_status_chk,
  ALTER COLUMN booking_status DROP NOT NULL,
  ALTER COLUMN booking_date DROP NOT NULL,
  ALTER COLUMN date_initiation DROP NOT NULL,
  ALTER COLUMN rent_duration DROP NOT NULL,
  ALTER COLUMN end_date DROP NOT NULL,
  ALTER COLUMN total_price DROP NOT NULL,
  DROP COLUMN IF EXISTS status_changed_at,
  DROP COLUMN IF EXISTS cancel_reason,
  DROP COLUMN IF EXISTS cancelled_at,
  DROP COLUMN IF EXISTS payment_due_at,
  DROP COLUMN IF EXISTS decision_note,
  DROP COLUMN IF EXISTS decided_at,
  DROP COLUMN IF EXISTS request_note,
  DROP COLUMN IF EXISTS price_per_month;

-- btree_gist tidak terpasang sebelum M06 di realkost_dev; dilepas hanya bila tidak dipakai objek lain.
DROP EXTENSION IF EXISTS btree_gist RESTRICT;
