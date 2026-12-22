-- =====================================================================
-- M04 (DOWN) — menghapus semua objek akun & keamanan, mengembalikan owner/customer
-- ke struktur setelah M03.
--
-- PERINGATAN DATA: rollback ini MENGHAPUS akun admin, sesi login, dan token.
-- Karena itu ia MENOLAK berjalan bila tabel admin / auth_session / auth_token berisi
-- data, kecuali diizinkan eksplisit dalam transaksi yang sama:
--     SET LOCAL realkost.allow_data_loss = 'on';
-- Status akun (Suspended), waktu verifikasi email, dan data login juga hilang.
--
-- Kolom password dikembalikan ke varchar(100). Bila ada nilai lebih dari 100 karakter,
-- rollback berhenti (bukan memotong hash diam-diam).
-- =====================================================================

DO $$
DECLARE
  admins   integer;
  sessions integer;
  tokens   integer;
  suspended integer;
  too_long integer;
BEGIN
  SELECT count(*) INTO admins   FROM admin;
  SELECT count(*) INTO sessions FROM auth_session;
  SELECT count(*) INTO tokens   FROM auth_token;
  SELECT (SELECT count(*) FROM owner    WHERE account_status = 'Suspended')
       + (SELECT count(*) FROM customer WHERE account_status = 'Suspended')
    INTO suspended;

  IF (admins + sessions + tokens + suspended) > 0
     AND current_setting('realkost.allow_data_loss', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION
      'Rollback M04 ditolak: % admin, % sesi, % token, % akun ditangguhkan akan hilang. Set realkost.allow_data_loss = on bila memang disengaja.',
      admins, sessions, tokens, suspended;
  END IF;

  SELECT (SELECT count(*) FROM owner    WHERE length(owner_password) > 100)
       + (SELECT count(*) FROM customer WHERE length(cust_password)  > 100)
    INTO too_long;
  IF too_long > 0 THEN
    RAISE EXCEPTION 'Rollback M04 ditolak: % password lebih dari 100 karakter tidak muat di varchar(100).', too_long;
  END IF;
END
$$;

-- 1. Tabel turunan dulu (FK ke email_registry), lalu registry, lalu admin.
DROP TABLE auth_token;
DROP TABLE auth_session;

DROP TRIGGER email_registry_block_truncate ON email_registry;
DROP TRIGGER owner_block_truncate          ON owner;
DROP TRIGGER customer_block_truncate       ON customer;

DROP TRIGGER owner_sync_email_registry    ON owner;
DROP TRIGGER customer_sync_email_registry ON customer;
-- trigger milik tabel admin ikut terhapus bersama tabelnya.

DROP TABLE email_registry;   -- trigger email_registry_check & email_registry_invalidate_tokens ikut terhapus
DROP TABLE admin;            -- admin_id_seq (OWNED BY) ikut terhapus

DROP FUNCTION realkost_invalidate_tokens_on_email_change();
DROP FUNCTION realkost_check_email_registry();
DROP FUNCTION realkost_sync_email_registry();
DROP FUNCTION realkost_guard_last_super_admin();
DROP FUNCTION realkost_block_truncate();

-- 2. owner & customer kembali ke struktur setelah M03.
DROP INDEX owner_email_uq;
DROP INDEX customer_email_uq;

ALTER TABLE owner
  DROP CONSTRAINT owner_email_format_chk,
  DROP CONSTRAINT owner_account_status_chk,
  DROP CONSTRAINT owner_suspended_chk,
  DROP CONSTRAINT owner_failed_login_chk,
  DROP CONSTRAINT owner_password_hashed_chk,
  DROP COLUMN email_verified_at,
  DROP COLUMN account_status,
  DROP COLUMN suspended_at,
  DROP COLUMN suspension_reason,
  DROP COLUMN failed_login_count,
  DROP COLUMN locked_until,
  DROP COLUMN last_login_at,
  DROP COLUMN password_changed_at;

ALTER TABLE customer
  DROP CONSTRAINT customer_email_format_chk,
  DROP CONSTRAINT customer_account_status_chk,
  DROP CONSTRAINT customer_suspended_chk,
  DROP CONSTRAINT customer_failed_login_chk,
  DROP CONSTRAINT customer_password_hashed_chk,
  DROP COLUMN email_verified_at,
  DROP COLUMN account_status,
  DROP COLUMN suspended_at,
  DROP COLUMN suspension_reason,
  DROP COLUMN failed_login_count,
  DROP COLUMN locked_until,
  DROP COLUMN last_login_at,
  DROP COLUMN password_changed_at;

DROP FUNCTION realkost_is_valid_email(text);

ALTER TABLE owner    ALTER COLUMN owner_password TYPE varchar(100);
ALTER TABLE customer ALTER COLUMN cust_password  TYPE varchar(100);
