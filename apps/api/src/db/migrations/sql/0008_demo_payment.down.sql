-- Rollback 0008. Pembayaran bersifat append-only (tidak bisa dihapus), jadi rollback ditolak
-- bila sudah ada pembayaran simulasi — daripada diam-diam melanggar constraint lama.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM payment WHERE provider = 'demo') THEN
    RAISE EXCEPTION 'Sudah ada pembayaran simulasi (provider=demo); rollback 0008 dibatalkan.' USING ERRCODE = 'P0001';
  END IF;
END
$$;

ALTER TABLE payment DROP CONSTRAINT payment_demo_order_chk;
ALTER TABLE payment DROP CONSTRAINT payment_provider_chk;
ALTER TABLE payment ADD CONSTRAINT payment_provider_chk CHECK (provider IN ('legacy', 'midtrans'));
