-- Snapshot schema.sql = hasil migrasi 0001–0007. Catat sebagai sudah diterapkan agar migrate.ts hanya menjalankan 0008+.
INSERT INTO public.realkost_migration (name, "timestamp") VALUES
  ('0001_id_sequences', '2026-12-12T00:00:00.000Z'),
  ('0002_relation_integrity', '2026-12-12T00:00:01.000Z'),
  ('0003_timestamps_soft_delete', '2026-12-12T00:00:02.000Z'),
  ('0004_accounts_security', '2026-12-12T00:00:03.000Z'),
  ('0005_listings_moderation', '2026-12-12T00:00:04.000Z'),
  ('0006_booking_payment', '2026-12-12T00:00:05.000Z'),
  ('0007_reviews', '2026-12-12T00:00:06.000Z');
