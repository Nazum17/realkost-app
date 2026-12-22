-- =====================================================================
-- M03 (DOWN) — menghapus kolom timestamp & soft delete.
-- Syarat: M04 sudah di-rollback (trigger tabel admin memakai realkost_touch_updated_at).
--
-- PERINGATAN DATA: bila sudah ada baris yang di-soft-delete (deleted_at terisi),
-- menghapus kolom deleted_at membuat baris itu TAMPIL LAGI sebagai data aktif.
-- Karena itu rollback ini MENOLAK berjalan bila ada deleted_at terisi, kecuali
-- diizinkan eksplisit dalam transaksi yang sama:
--     SET LOCAL realkost.allow_data_loss = 'on';
-- =====================================================================

DO $$
DECLARE
  soft_deleted integer;
BEGIN
  IF to_regclass('public.admin') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback M03 ditolak: rollback M04 dulu (tabel admin masih ada).';
  END IF;

  SELECT (SELECT count(*) FROM owner          WHERE deleted_at IS NOT NULL)
       + (SELECT count(*) FROM customer       WHERE deleted_at IS NOT NULL)
       + (SELECT count(*) FROM boardinghouse  WHERE deleted_at IS NOT NULL)
       + (SELECT count(*) FROM room           WHERE deleted_at IS NOT NULL)
       + (SELECT count(*) FROM roomphoto      WHERE deleted_at IS NOT NULL)
       + (SELECT count(*) FROM customerreview WHERE deleted_at IS NOT NULL)
    INTO soft_deleted;

  IF soft_deleted > 0 AND current_setting('realkost.allow_data_loss', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Rollback M03 ditolak: % baris sudah di-soft-delete dan akan tampil lagi. Set realkost.allow_data_loss = on bila memang disengaja.', soft_deleted;
  END IF;
END
$$;

DROP TRIGGER owner_touch_updated_at          ON owner;
DROP TRIGGER customer_touch_updated_at       ON customer;
DROP TRIGGER boardinghouse_touch_updated_at  ON boardinghouse;
DROP TRIGGER room_touch_updated_at           ON room;
DROP TRIGGER roomphoto_touch_updated_at      ON roomphoto;
DROP TRIGGER customerreview_touch_updated_at ON customerreview;
DROP TRIGGER booking_touch_updated_at        ON booking;
DROP TRIGGER payment_touch_updated_at        ON payment;

DROP FUNCTION realkost_touch_updated_at();

ALTER TABLE owner          DROP COLUMN created_at, DROP COLUMN updated_at, DROP COLUMN deleted_at;
ALTER TABLE customer       DROP COLUMN created_at, DROP COLUMN updated_at, DROP COLUMN deleted_at;
ALTER TABLE boardinghouse  DROP COLUMN created_at, DROP COLUMN updated_at, DROP COLUMN deleted_at;
ALTER TABLE room           DROP COLUMN created_at, DROP COLUMN updated_at, DROP COLUMN deleted_at;
ALTER TABLE roomphoto      DROP COLUMN created_at, DROP COLUMN updated_at, DROP COLUMN deleted_at;
ALTER TABLE customerreview DROP COLUMN created_at, DROP COLUMN updated_at, DROP COLUMN deleted_at;
ALTER TABLE booking        DROP COLUMN created_at, DROP COLUMN updated_at;
ALTER TABLE payment        DROP COLUMN created_at, DROP COLUMN updated_at;
