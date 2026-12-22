-- =====================================================================
-- Skenario uji M01–M04. BELUM PERNAH DIJALANKAN.
-- Hanya untuk database UJI sekali pakai (salinan dari dump) setelah M01–M04 diterapkan.
-- Seluruh skrip berada dalam satu transaksi yang di-ROLLBACK di akhir: tidak ada
-- perubahan yang tersimpan. Setiap blok mencetak "LULUS ..." atau menghentikan skrip.
-- Jalankan: psql -v ON_ERROR_STOP=1 -f 90_test_scenarios.sql
-- =====================================================================
BEGIN;

-- Hash argon2id palsu (formatnya benar) untuk lolos CHECK. Bukan password sungguhan.
-- Fungsi sementara (pg_temp) hilang otomatis saat sesi berakhir.
CREATE FUNCTION pg_temp.h() RETURNS text LANGUAGE sql AS
$f$ SELECT '$argon2id$v=19$m=19456,t=2,p=1$dGVzdHNhbHQ$dGVzdGhhc2h0ZXN0aGFzaHRlc3RoYXNo' $f$;

-- ---------- M01: ID otomatis ----------
-- Catatan: nextval tidak ikut di-ROLLBACK, jadi angka pastinya bergantung pada berapa kali
-- uji pernah dijalankan. Yang diuji adalah sifatnya: lebih besar dari semua ID lama,
-- berurutan, dan berformat minimal 3 digit.
DO $$
DECLARE id1 text; id2 text; max_old bigint;
BEGIN
  SELECT max(facility_id::bigint) INTO max_old FROM facility;
  INSERT INTO facility (facility_name, facility_type) VALUES ('Uji A', 'Room') RETURNING facility_id INTO id1;
  INSERT INTO facility (facility_name, facility_type) VALUES ('Uji B', 'Room') RETURNING facility_id INTO id2;
  IF id1::bigint <= max_old OR id2::bigint <> id1::bigint + 1 OR length(id1) < 3 THEN
    RAISE EXCEPTION 'GAGAL M01: dapat % dan % (ID lama terbesar %)', id1, id2, max_old;
  END IF;
  RAISE NOTICE 'LULUS M01: ID baru % dan % berurutan setelah ID lama terbesar %', id1, id2, max_old;
END $$;

DO $$
DECLARE r text;
BEGIN
  SELECT lpad(v::text, greatest(3, length(v::text)), '0') INTO r FROM (VALUES (1000::bigint)) t(v);
  IF r <> '1000' THEN RAISE EXCEPTION 'GAGAL M01: format 1000 = %', r; END IF;
  RAISE NOTICE 'LULUS M01: ID ke-1000 tetap "1000" (tidak terpotong)';
END $$;

DO $$
DECLARE pid integer; max_old integer;
BEGIN
  SELECT max(photo_id) INTO max_old FROM roomphoto;
  INSERT INTO roomphoto (b_house_id, room_id, photo_url) VALUES ('001', '001', 'https://contoh.test/a.jpg') RETURNING photo_id INTO pid;
  IF pid <= max_old THEN RAISE EXCEPTION 'GAGAL M01: photo_id baru % tidak melewati %', pid, max_old; END IF;
  RAISE NOTICE 'LULUS M01: insert foto tidak bentrok (photo_id %)', pid;
END $$;

-- ---------- M02: RESTRICT & NOT NULL ----------
DO $$
BEGIN
  BEGIN
    DELETE FROM owner WHERE owner_id = '001';
    RAISE EXCEPTION 'GAGAL M02: owner yang punya kos berhasil dihapus';
  EXCEPTION WHEN restrict_violation THEN
    RAISE NOTICE 'LULUS M02: hapus owner yang punya kos ditolak';
  END;
  BEGIN
    DELETE FROM booking WHERE booking_id = '001';
    RAISE EXCEPTION 'GAGAL M02: booking yang punya pembayaran berhasil dihapus';
  EXCEPTION WHEN restrict_violation THEN
    RAISE NOTICE 'LULUS M02: hapus booking yang punya pembayaran ditolak';
  END;
  BEGIN
    INSERT INTO payment (payment_total, payment_status) VALUES (1000, 'Unpaid');
    RAISE EXCEPTION 'GAGAL M02: pembayaran tanpa booking diterima';
  EXCEPTION WHEN not_null_violation THEN
    RAISE NOTICE 'LULUS M02: pembayaran tanpa booking ditolak';
  END;
END $$;

-- ---------- M03: updated_at otomatis ----------
DO $$
DECLARE before_ts timestamptz; after_ts timestamptz;
BEGIN
  SELECT updated_at INTO before_ts FROM room WHERE room_id = '001';
  UPDATE room SET room_floor = room_floor WHERE room_id = '001';
  SELECT updated_at INTO after_ts FROM room WHERE room_id = '001';
  -- Migrasi berjalan di transaksi sebelumnya, jadi now() transaksi uji ini pasti lebih baru.
  IF after_ts <= before_ts THEN RAISE EXCEPTION 'GAGAL M03: updated_at tidak berubah (% -> %)', before_ts, after_ts; END IF;
  RAISE NOTICE 'LULUS M03: updated_at diisi trigger';
END $$;

-- ---------- M04: email unik lintas peran ----------
DO $$
DECLARE taken text;
BEGIN
  SELECT owner_email INTO taken FROM owner LIMIT 1;

  -- Email owner dipakai mendaftar sebagai customer -> ditolak.
  BEGIN
    INSERT INTO customer (cust_email, cust_name, cust_password)
    VALUES (taken, 'Uji Lintas Peran', pg_temp.h());
    RAISE EXCEPTION 'GAGAL M04: email owner bisa dipakai customer';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'LULUS M04: email owner ditolak untuk customer';
  END;

  -- Versi huruf besar / spasi -> ditolak oleh CHECK (aplikasi wajib menormalkan dulu).
  BEGIN
    INSERT INTO customer (cust_email, cust_name, cust_password)
    VALUES ('  ' || upper(taken), 'Uji Kapital', pg_temp.h());
    RAISE EXCEPTION 'GAGAL M04: email tidak ternormalisasi diterima';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'LULUS M04: email berhuruf besar/berspasi ditolak';
  END;

  -- Email owner dipakai untuk admin -> ditolak.
  BEGIN
    INSERT INTO admin (admin_email, admin_name, admin_password, admin_role)
    VALUES (taken, 'Uji Admin', pg_temp.h(), 'moderator');
    RAISE EXCEPTION 'GAGAL M04: email owner bisa dipakai admin';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'LULUS M04: email owner ditolak untuk admin';
  END;

  -- Ganti email customer ke email yang dipakai owner -> ditolak.
  BEGIN
    UPDATE customer SET cust_email = taken, cust_password = pg_temp.h() WHERE cust_id = '001';
    RAISE EXCEPTION 'GAGAL M04: ganti email ke milik akun lain diterima';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'LULUS M04: ganti email ke milik akun lain ditolak';
  END;

  -- Menulis langsung ke registry ("memesan" email) -> ditolak.
  BEGIN
    INSERT INTO email_registry (email_normalized, account_type, account_id) VALUES ('pesan@contoh.test', 'customer', '999');
    RAISE EXCEPTION 'GAGAL M04: registry bisa ditulis langsung';
  EXCEPTION WHEN raise_exception THEN
    RAISE NOTICE 'LULUS M04: tulis langsung ke registry ditolak';
  END;
END $$;

-- Pendaftaran sah + ganti email + hapus permanen menjaga registry tetap sinkron.
DO $$
DECLARE cid text; n integer;
BEGIN
  INSERT INTO customer (cust_email, cust_name, cust_password) VALUES ('baru@contoh.test', 'Uji Baru', pg_temp.h())
  RETURNING cust_id INTO cid;
  SELECT count(*) INTO n FROM email_registry WHERE email_normalized = 'baru@contoh.test' AND account_id = cid;
  IF n <> 1 THEN RAISE EXCEPTION 'GAGAL M04: registry tidak terisi'; END IF;

  UPDATE customer SET cust_email = 'ganti@contoh.test' WHERE cust_id = cid;
  SELECT count(*) INTO n FROM email_registry WHERE email_normalized = 'ganti@contoh.test' AND account_id = cid;
  IF n <> 1 THEN RAISE EXCEPTION 'GAGAL M04: registry tidak ikut berubah'; END IF;

  DELETE FROM customer WHERE cust_id = cid;
  SELECT count(*) INTO n FROM email_registry WHERE account_type = 'customer' AND account_id = cid;
  IF n <> 0 THEN RAISE EXCEPTION 'GAGAL M04: registry tidak dibersihkan'; END IF;
  RAISE NOTICE 'LULUS M04: daftar, ganti email, hapus permanen tetap sinkron';
END $$;

-- Password teks biasa ditolak untuk akun baru.
DO $$
BEGIN
  BEGIN
    INSERT INTO owner (owner_email, owner_name, owner_password) VALUES ('polos@contoh.test', 'Uji', 'rahasia123');
    RAISE EXCEPTION 'GAGAL M04: password teks biasa diterima';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'LULUS M04: password teks biasa ditolak';
  END;
END $$;

-- Super Admin terakhir tidak bisa diturunkan; sesi ikut terhapus bila akun dihapus.
DO $$
DECLARE a1 text; a2 text; n integer;
BEGIN
  INSERT INTO admin (admin_email, admin_name, admin_password, admin_role)
  VALUES ('sa@contoh.test', 'Super Uji', pg_temp.h(), 'super_admin') RETURNING admin_id INTO a1;

  BEGIN
    UPDATE admin SET admin_role = 'moderator' WHERE admin_id = a1;
    RAISE EXCEPTION 'GAGAL M04: Super Admin terakhir bisa diturunkan';
  EXCEPTION WHEN raise_exception THEN
    RAISE NOTICE 'LULUS M04: Super Admin terakhir tidak bisa diturunkan';
  END;

  INSERT INTO admin (admin_email, admin_name, admin_password, admin_role, created_by)
  VALUES ('mod@contoh.test', 'Moderator Uji', pg_temp.h(), 'moderator', a1) RETURNING admin_id INTO a2;

  INSERT INTO auth_session (token_hash, csrf_token, account_type, account_id, expires_at)
  VALUES (sha256('uji-sesi'::bytea), repeat('x', 43), 'admin', a2, now() + interval '1 hour');

  DELETE FROM admin WHERE admin_id = a2;
  SELECT count(*) INTO n FROM auth_session WHERE account_type = 'admin' AND account_id = a2;
  IF n <> 0 THEN RAISE EXCEPTION 'GAGAL M04: sesi akun terhapus masih ada'; END IF;
  RAISE NOTICE 'LULUS M04: sesi ikut terhapus bersama akunnya';
END $$;

-- Sesi untuk akun yang tidak ada -> ditolak (FK ke registry).
DO $$
BEGIN
  BEGIN
    INSERT INTO auth_session (token_hash, csrf_token, account_type, account_id, expires_at)
    VALUES (sha256('palsu'::bytea), repeat('x', 43), 'customer', '999', now() + interval '1 hour');
    RAISE EXCEPTION 'GAGAL M04: sesi untuk akun fiktif diterima';
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'LULUS M04: sesi untuk akun fiktif ditolak';
  END;
END $$;

-- Token yang belum dipakai batal saat email berubah.
DO $$
DECLARE cid text; n integer;
BEGIN
  INSERT INTO customer (cust_email, cust_name, cust_password) VALUES ('token@contoh.test', 'Uji Token', pg_temp.h())
  RETURNING cust_id INTO cid;
  INSERT INTO auth_token (token_hash, purpose, account_type, account_id, expires_at)
  VALUES (sha256('uji-token'::bytea), 'reset_password', 'customer', cid, now() + interval '30 minutes');
  UPDATE customer SET cust_email = 'token2@contoh.test' WHERE cust_id = cid;
  SELECT count(*) INTO n FROM auth_token WHERE account_id = cid AND account_type = 'customer';
  IF n <> 0 THEN RAISE EXCEPTION 'GAGAL M04: token lama masih berlaku'; END IF;
  RAISE NOTICE 'LULUS M04: token lama batal saat email berubah';
END $$;

-- TRUNCATE tabel akun ditolak.
DO $$
BEGIN
  BEGIN
    TRUNCATE email_registry CASCADE;
    RAISE EXCEPTION 'GAGAL M04: TRUNCATE diterima';
  EXCEPTION WHEN raise_exception THEN
    RAISE NOTICE 'LULUS M04: TRUNCATE ditolak';
  END;
END $$;

ROLLBACK;
