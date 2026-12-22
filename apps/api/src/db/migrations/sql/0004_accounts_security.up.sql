-- =====================================================================
-- M04 (UP) — Akun & keamanan
-- Status: DISETUJUI 12-12-2026, diuji di realkost_migtest (lihat docs/phase-2/LAPORAN-UJI-M01-M04.md). Jalankan dalam SATU transaksi.
-- Syarat: M01 (realkost_next_id) dan M03 (realkost_touch_updated_at) sudah jalan.
--
-- Tujuan:
--   A. Satu email = satu akun di SELURUH platform (Customer, Owner, Admin), ditegakkan
--      oleh PostgreSQL, bukan hanya oleh frontend/backend.
--   B. Tabel admin dua tingkat: super_admin dan moderator.
--   C. Status akun (Active/Suspended), verifikasi email, penguncian login.
--   D. Sesi login di server (auth_session) dan token sekali pakai (auth_token) untuk
--      verifikasi email & reset password. Hanya HASH token yang disimpan.
--
-- Data yang ada: TIDAK ada baris yang diubah. Kolom baru terisi nilai default
-- (Active, belum terverifikasi, 0 percobaan gagal). Password lama (teks biasa, data
-- dummy) dibiarkan apa adanya; akun-akun itu tidak bisa login sampai password-nya
-- di-hash ulang lewat seed dev atau reset password (lihat bagian 3).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Pemeriksaan awal
-- ---------------------------------------------------------------------
DO $$
DECLARE
  n integer;
BEGIN
  -- Email ganda, di dalam satu tabel maupun lintas tabel (setelah lower + trim).
  SELECT count(*) INTO n FROM (
    SELECT lower(btrim(e)) AS email
    FROM (SELECT owner_email AS e FROM owner UNION ALL SELECT cust_email FROM customer) x
    GROUP BY 1 HAVING count(*) > 1
  ) d;
  IF n > 0 THEN
    RAISE EXCEPTION 'M04 dibatalkan: % alamat email dipakai lebih dari satu akun.', n;
  END IF;

  -- Email harus sudah huruf kecil tanpa spasi tepi, dan berformat wajar.
  SELECT count(*) INTO n FROM (
    SELECT owner_email AS e FROM owner UNION ALL SELECT cust_email FROM customer
  ) x
  WHERE e <> lower(btrim(e))
     OR length(e) NOT BETWEEN 6 AND 100
     OR e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$';
  IF n > 0 THEN
    RAISE EXCEPTION 'M04 dibatalkan: % email belum ternormalisasi atau formatnya salah.', n;
  END IF;
END
$$;

-- ---------------------------------------------------------------------
-- 1. Fungsi bersama
-- ---------------------------------------------------------------------

-- Pola email yang dipakai semua CHECK (cukup longgar untuk email nyata, menolak sampah).
CREATE FUNCTION realkost_is_valid_email(e text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT e = lower(btrim(e))
     AND length(e) BETWEEN 6 AND 100
     AND e ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
$$;

-- Tabel akun tidak boleh di-TRUNCATE: TRUNCATE melewati trigger baris sehingga
-- email_registry bisa tidak sinkron. Hapus data dengan DELETE.
CREATE FUNCTION realkost_block_truncate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE % tidak diizinkan; gunakan DELETE agar email_registry tetap sinkron.', TG_TABLE_NAME;
END
$$;

-- ---------------------------------------------------------------------
-- 2. Penyesuaian tabel owner & customer
-- ---------------------------------------------------------------------

-- 2a. Kolom password dilebarkan 100 -> 255 untuk hash argon2id (±97 karakter, plus ruang
--     bila parameter hash dinaikkan). Pelebaran varchar tidak menulis ulang tabel.
ALTER TABLE owner    ALTER COLUMN owner_password TYPE varchar(255);
ALTER TABLE customer ALTER COLUMN cust_password  TYPE varchar(255);

-- 2b. Kolom status & keamanan akun.
ALTER TABLE owner
  ADD COLUMN email_verified_at   timestamptz,
  ADD COLUMN account_status      varchar(20) NOT NULL DEFAULT 'Active',
  ADD COLUMN suspended_at        timestamptz,
  ADD COLUMN suspension_reason   varchar(500),
  ADD COLUMN failed_login_count  smallint    NOT NULL DEFAULT 0,
  ADD COLUMN locked_until        timestamptz,
  ADD COLUMN last_login_at       timestamptz,
  ADD COLUMN password_changed_at timestamptz;

ALTER TABLE customer
  ADD COLUMN email_verified_at   timestamptz,
  ADD COLUMN account_status      varchar(20) NOT NULL DEFAULT 'Active',
  ADD COLUMN suspended_at        timestamptz,
  ADD COLUMN suspension_reason   varchar(500),
  ADD COLUMN failed_login_count  smallint    NOT NULL DEFAULT 0,
  ADD COLUMN locked_until        timestamptz,
  ADD COLUMN last_login_at       timestamptz,
  ADD COLUMN password_changed_at timestamptz;

-- 2c. Aturan data.
ALTER TABLE owner
  ADD CONSTRAINT owner_email_format_chk     CHECK (realkost_is_valid_email(owner_email)),
  ADD CONSTRAINT owner_account_status_chk   CHECK (account_status IN ('Active', 'Suspended')),
  ADD CONSTRAINT owner_suspended_chk        CHECK (account_status <> 'Suspended' OR suspended_at IS NOT NULL),
  ADD CONSTRAINT owner_failed_login_chk     CHECK (failed_login_count >= 0);

ALTER TABLE customer
  ADD CONSTRAINT customer_email_format_chk   CHECK (realkost_is_valid_email(cust_email)),
  ADD CONSTRAINT customer_account_status_chk CHECK (account_status IN ('Active', 'Suspended')),
  ADD CONSTRAINT customer_suspended_chk      CHECK (account_status <> 'Suspended' OR suspended_at IS NOT NULL),
  ADD CONSTRAINT customer_failed_login_chk   CHECK (failed_login_count >= 0);

-- 2d. Password baru WAJIB berupa hash argon2id. NOT VALID = baris lama (dummy teks biasa)
--     tidak diperiksa sekarang, tetapi setiap INSERT dan setiap UPDATE baris akan diperiksa.
--     Konsekuensi: baris dummy lama tidak bisa di-UPDATE sebelum password-nya di-hash
--     (seed dev akan melakukannya). Setelah semua baris ter-hash, constraint bisa
--     di-VALIDATE agar berlaku penuh.
ALTER TABLE owner
  ADD CONSTRAINT owner_password_hashed_chk    CHECK (owner_password LIKE '$argon2id$%') NOT VALID;
ALTER TABLE customer
  ADD CONSTRAINT customer_password_hashed_chk CHECK (cust_password LIKE '$argon2id$%') NOT VALID;

-- 2e. Email unik per tabel (lapisan kedua; lapisan utama ada di email_registry).
CREATE UNIQUE INDEX owner_email_uq    ON owner (owner_email);
CREATE UNIQUE INDEX customer_email_uq ON customer (cust_email);

-- ---------------------------------------------------------------------
-- 3. Tabel admin (Super Admin & Moderator)
-- ---------------------------------------------------------------------
CREATE SEQUENCE admin_id_seq AS bigint MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;

CREATE TABLE admin (
  admin_id            varchar(10)  PRIMARY KEY DEFAULT realkost_next_id('admin_id_seq'),
  admin_email         varchar(100) NOT NULL,
  admin_name          varchar(100) NOT NULL,
  admin_password      varchar(255) NOT NULL,
  admin_role          varchar(20)  NOT NULL,
  account_status      varchar(20)  NOT NULL DEFAULT 'Active',
  suspended_at        timestamptz,
  suspension_reason   varchar(500),
  failed_login_count  smallint     NOT NULL DEFAULT 0,
  locked_until        timestamptz,
  last_login_at       timestamptz,
  password_changed_at timestamptz,
  created_by          varchar(10),
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  CONSTRAINT admin_email_format_chk   CHECK (realkost_is_valid_email(admin_email)),
  CONSTRAINT admin_name_chk           CHECK (btrim(admin_name) <> ''),
  CONSTRAINT admin_password_hashed_chk CHECK (admin_password LIKE '$argon2id$%'),
  CONSTRAINT admin_role_chk           CHECK (admin_role IN ('super_admin', 'moderator')),
  CONSTRAINT admin_account_status_chk CHECK (account_status IN ('Active', 'Suspended')),
  CONSTRAINT admin_suspended_chk      CHECK (account_status <> 'Suspended' OR suspended_at IS NOT NULL),
  CONSTRAINT admin_failed_login_chk   CHECK (failed_login_count >= 0),
  CONSTRAINT admin_created_by_fk      FOREIGN KEY (created_by) REFERENCES admin (admin_id)
                                      ON UPDATE CASCADE ON DELETE RESTRICT
);
ALTER SEQUENCE admin_id_seq OWNED BY admin.admin_id;

CREATE UNIQUE INDEX admin_email_uq ON admin (admin_email);
CREATE INDEX admin_created_by_idx  ON admin (created_by);

COMMENT ON TABLE admin IS
  'Akun internal. super_admin: semua wewenang. moderator: verifikasi listing, moderasi ulasan, laporan. Super Admin pertama dibuat lewat skrip CLI, bukan lewat migrasi (tidak ada password bawaan).';

CREATE TRIGGER admin_touch_updated_at BEFORE UPDATE ON admin
  FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();

-- Harus selalu ada minimal satu Super Admin aktif. Mencegah platform terkunci tanpa
-- pengelola (misalnya Super Admin terakhir menurunkan perannya sendiri).
CREATE FUNCTION realkost_guard_last_super_admin()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.admin_role = 'super_admin'
     AND OLD.account_status = 'Active'
     AND OLD.deleted_at IS NULL
     AND (
       TG_OP = 'DELETE'
       OR NEW.admin_role <> 'super_admin'
       OR NEW.account_status <> 'Active'
       OR NEW.deleted_at IS NOT NULL
     )
  THEN
    -- FOR UPDATE: dua penurunan bersamaan tidak bisa sama-sama lolos.
    PERFORM 1 FROM admin
     WHERE admin_id <> OLD.admin_id
       AND admin_role = 'super_admin'
       AND account_status = 'Active'
       AND deleted_at IS NULL
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tidak bisa menonaktifkan, menurunkan, atau menghapus Super Admin aktif terakhir.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER admin_guard_last_super_admin BEFORE UPDATE OR DELETE ON admin
  FOR EACH ROW EXECUTE FUNCTION realkost_guard_last_super_admin();

-- ---------------------------------------------------------------------
-- 4. email_registry — satu email = satu akun di seluruh platform
-- ---------------------------------------------------------------------
-- PRIMARY KEY pada email_normalized adalah penjamin utamanya. Indeks unik PostgreSQL
-- bersifat atomik: dua pendaftaran bersamaan dengan email yang sama (meski satu sebagai
-- Customer dan satu sebagai Owner) tidak mungkin sama-sama berhasil.
CREATE TABLE email_registry (
  email_normalized varchar(100) PRIMARY KEY,
  account_type     varchar(10)  NOT NULL,
  account_id       varchar(10)  NOT NULL,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT email_registry_email_chk   CHECK (realkost_is_valid_email(email_normalized)),
  CONSTRAINT email_registry_type_chk    CHECK (account_type IN ('customer', 'owner', 'admin')),
  CONSTRAINT email_registry_account_uq  UNIQUE (account_type, account_id)
);

COMMENT ON TABLE email_registry IS
  'Indeks semua akun. Diisi HANYA oleh trigger pada customer/owner/admin. Aplikasi tidak menulis ke tabel ini secara langsung.';

-- 4a. Isi dari akun yang sudah ada.
INSERT INTO email_registry (email_normalized, account_type, account_id)
SELECT lower(btrim(owner_email)), 'owner', owner_id FROM owner;

INSERT INTO email_registry (email_normalized, account_type, account_id)
SELECT lower(btrim(cust_email)), 'customer', cust_id FROM customer;

-- 4b. Sinkronisasi otomatis dari tabel akun ke registry.
--     Argumen trigger: (account_type, nama kolom ID, nama kolom email).
CREATE FUNCTION realkost_sync_email_registry()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  acc_type  text := TG_ARGV[0];
  id_col    text := TG_ARGV[1];
  email_col text := TG_ARGV[2];
  new_id    text;
  new_email text;
  old_id    text;
  old_email text;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    new_id    := to_jsonb(NEW) ->> id_col;
    new_email := lower(btrim(to_jsonb(NEW) ->> email_col));
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    old_id    := to_jsonb(OLD) ->> id_col;
    old_email := lower(btrim(to_jsonb(OLD) ->> email_col));
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Bila email sudah dipakai akun mana pun: unique_violation pada email_registry_pkey,
    -- seluruh INSERT dibatalkan.
    INSERT INTO email_registry (email_normalized, account_type, account_id)
    VALUES (new_email, acc_type, new_id);

  ELSIF TG_OP = 'UPDATE' THEN
    IF new_email IS DISTINCT FROM old_email OR new_id IS DISTINCT FROM old_id THEN
      UPDATE email_registry
         SET email_normalized = new_email,
             account_id       = new_id,
             updated_at       = now()
       WHERE account_type = acc_type
         AND account_id   = old_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'email_registry tidak memuat akun % %', acc_type, old_id;
      END IF;
    END IF;

  ELSIF TG_OP = 'DELETE' THEN
    -- Hanya untuk hapus permanen. Soft delete (deleted_at) TIDAK melepas email.
    DELETE FROM email_registry
     WHERE account_type = acc_type
       AND account_id   = old_id;
  END IF;

  RETURN NULL;
END
$$;

CREATE TRIGGER owner_sync_email_registry
  AFTER INSERT OR DELETE OR UPDATE OF owner_email, owner_id ON owner
  FOR EACH ROW EXECUTE FUNCTION realkost_sync_email_registry('owner', 'owner_id', 'owner_email');

CREATE TRIGGER customer_sync_email_registry
  AFTER INSERT OR DELETE OR UPDATE OF cust_email, cust_id ON customer
  FOR EACH ROW EXECUTE FUNCTION realkost_sync_email_registry('customer', 'cust_id', 'cust_email');

CREATE TRIGGER admin_sync_email_registry
  AFTER INSERT OR DELETE OR UPDATE OF admin_email, admin_id ON admin
  FOR EACH ROW EXECUTE FUNCTION realkost_sync_email_registry('admin', 'admin_id', 'admin_email');

-- 4c. Registry hanya boleh berisi akun yang benar-benar ada, dengan email yang sama.
--     Mencegah "memesan" email dengan menulis langsung ke registry.
CREATE FUNCTION realkost_check_email_registry()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.account_type = 'customer' THEN
    PERFORM 1 FROM customer WHERE cust_id = NEW.account_id AND lower(btrim(cust_email)) = NEW.email_normalized;
  ELSIF NEW.account_type = 'owner' THEN
    PERFORM 1 FROM owner WHERE owner_id = NEW.account_id AND lower(btrim(owner_email)) = NEW.email_normalized;
  ELSE
    PERFORM 1 FROM admin WHERE admin_id = NEW.account_id AND lower(btrim(admin_email)) = NEW.email_normalized;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'email_registry hanya boleh diisi oleh trigger akun (akun % % tidak cocok).',
      NEW.account_type, NEW.account_id;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER email_registry_check
  BEFORE INSERT OR UPDATE ON email_registry
  FOR EACH ROW EXECUTE FUNCTION realkost_check_email_registry();

-- 4d. TRUNCATE dilarang pada tabel akun & registry.
CREATE TRIGGER owner_block_truncate          BEFORE TRUNCATE ON owner          FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();
CREATE TRIGGER customer_block_truncate       BEFORE TRUNCATE ON customer       FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();
CREATE TRIGGER admin_block_truncate          BEFORE TRUNCATE ON admin          FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();
CREATE TRIGGER email_registry_block_truncate BEFORE TRUNCATE ON email_registry FOR EACH STATEMENT EXECUTE FUNCTION realkost_block_truncate();

-- ---------------------------------------------------------------------
-- 5. auth_session — sesi login di server
-- ---------------------------------------------------------------------
-- Browser memegang token acak 256-bit di cookie HttpOnly. Database hanya menyimpan
-- SHA-256 dari token itu, sehingga kebocoran database tidak memberi sesi yang bisa dipakai.
CREATE TABLE auth_session (
  session_id    uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    bytea        NOT NULL,
  csrf_token    varchar(64)  NOT NULL,
  account_type  varchar(10)  NOT NULL,
  account_id    varchar(10)  NOT NULL,
  remember_me   boolean      NOT NULL DEFAULT false,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  last_seen_at  timestamptz  NOT NULL DEFAULT now(),
  expires_at    timestamptz  NOT NULL,
  revoked_at    timestamptz,
  revoke_reason varchar(20),
  ip_address    inet,
  user_agent    varchar(400),
  CONSTRAINT auth_session_token_hash_uq  UNIQUE (token_hash),
  CONSTRAINT auth_session_token_hash_chk CHECK (octet_length(token_hash) = 32),
  CONSTRAINT auth_session_csrf_chk       CHECK (length(csrf_token) >= 43),
  CONSTRAINT auth_session_expiry_chk     CHECK (expires_at > created_at),
  CONSTRAINT auth_session_revoked_chk    CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  CONSTRAINT auth_session_reason_chk     CHECK (revoke_reason IN
    ('logout', 'logout_all', 'password_changed', 'suspended', 'rotated', 'admin')),
  -- Sesi selalu milik akun yang terdaftar. Akun dihapus permanen -> sesinya ikut terhapus.
  CONSTRAINT auth_session_account_fk FOREIGN KEY (account_type, account_id)
    REFERENCES email_registry (account_type, account_id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX auth_session_account_active_idx ON auth_session (account_type, account_id) WHERE revoked_at IS NULL;
CREATE INDEX auth_session_expires_idx        ON auth_session (expires_at);

-- ---------------------------------------------------------------------
-- 6. auth_token — token sekali pakai (verifikasi email, reset password)
-- ---------------------------------------------------------------------
CREATE TABLE auth_token (
  token_id     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   bytea       NOT NULL,
  purpose      varchar(20) NOT NULL,
  account_type varchar(10) NOT NULL,
  account_id   varchar(10) NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  CONSTRAINT auth_token_token_hash_uq  UNIQUE (token_hash),
  CONSTRAINT auth_token_token_hash_chk CHECK (octet_length(token_hash) = 32),
  CONSTRAINT auth_token_purpose_chk    CHECK (purpose IN ('verify_email', 'reset_password')),
  CONSTRAINT auth_token_expiry_chk     CHECK (expires_at > created_at),
  CONSTRAINT auth_token_used_chk       CHECK (used_at IS NULL OR used_at >= created_at),
  CONSTRAINT auth_token_account_fk FOREIGN KEY (account_type, account_id)
    REFERENCES email_registry (account_type, account_id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX auth_token_account_open_idx ON auth_token (account_type, account_id, purpose) WHERE used_at IS NULL;
CREATE INDEX auth_token_expires_idx      ON auth_token (expires_at);

-- Email akun berubah -> semua token yang belum dipakai otomatis batal, supaya link
-- verifikasi/reset yang terkirim ke alamat lama tidak bisa dipakai lagi.
CREATE FUNCTION realkost_invalidate_tokens_on_email_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM auth_token
   WHERE account_type = NEW.account_type
     AND account_id   = NEW.account_id
     AND used_at IS NULL;
  RETURN NULL;
END
$$;

CREATE TRIGGER email_registry_invalidate_tokens
  AFTER UPDATE OF email_normalized ON email_registry
  FOR EACH ROW
  WHEN (OLD.email_normalized IS DISTINCT FROM NEW.email_normalized)
  EXECUTE FUNCTION realkost_invalidate_tokens_on_email_change();
