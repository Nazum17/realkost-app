-- 0008 — Pembayaran SIMULASI (provider = 'demo') untuk demo kuliah di hosting gratis.
--
-- Tidak ada uang dan tidak ada penyedia pembayaran. Aturan yang sama dengan Midtrans tetap berlaku
-- karena trigger 0006 tidak membedakan provider selain 'legacy':
--   * baris baru wajib Unpaid, nominal diambil dari booking, booking harus AwaitingPayment & belum lewat batas;
--   * Unpaid → Paid hanya oleh aktor 'system';
--   * booking → Confirmed hanya bila ada pembayaran Paid dengan nominal sama.
-- Aplikasi hanya membuat baris 'demo' bila PAYMENT_MODE=demo (env.ts menolak kunci Midtrans di mode itu).
-- Baris 'demo' wajib berawalan DEMO- di order_id supaya tidak pernah tertukar dengan transaksi sungguhan.

ALTER TABLE payment DROP CONSTRAINT payment_provider_chk;
ALTER TABLE payment
  ADD CONSTRAINT payment_provider_chk CHECK (provider IN ('legacy', 'midtrans', 'demo')),
  ADD CONSTRAINT payment_demo_order_chk CHECK (provider <> 'demo' OR order_id LIKE 'DEMO-%');

COMMENT ON CONSTRAINT payment_demo_order_chk ON payment IS
  'Pembayaran simulasi (tanpa uang) selalu bertanda DEMO- agar tidak dianggap transaksi nyata.';
