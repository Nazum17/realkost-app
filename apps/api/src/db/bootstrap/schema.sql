-- RealKost — snapshot skema pada migrasi 0007 (dibuat dengan pg_dump --schema-only --no-owner --no-privileges
-- dari realkost_dev dalam transaksi read-only, 12-12-2026). TANPA DATA. Dipakai db-bootstrap untuk database BARU.
-- Jangan diedit manual: perubahan skema ditulis sebagai migrasi 0008+.
-- Meta-command psql (\\restrict) dibuang supaya bisa dijalankan lewat driver pg. Butuh PostgreSQL >= 17.
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.6
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: EXTENSION btree_gist; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';


--
-- Name: realkost_actor_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_actor_id() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  SELECT nullif(current_setting('realkost.actor_id', true), '')
$$;


--
-- Name: realkost_actor_type(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_actor_type() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  SELECT coalesce(nullif(current_setting('realkost.actor_type', true), ''), 'unknown')
$$;


--
-- Name: realkost_advance_bookings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_advance_bookings() RETURNS TABLE(expired_requests integer, expired_payments integer, activated integer, completed integer)
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM set_config('realkost.actor_type', 'system', true);
  PERFORM set_config('realkost.actor_id', '', true);

  UPDATE booking SET booking_status = 'Expired'
  WHERE booking_status = 'Pending' AND (created_at < now() - interval '48 hours' OR date_initiation < current_date);
  GET DIAGNOSTICS expired_requests = ROW_COUNT;

  UPDATE booking SET booking_status = 'Expired'
  WHERE booking_status = 'AwaitingPayment' AND payment_due_at <= now();
  GET DIAGNOSTICS expired_payments = ROW_COUNT;

  -- Tagihan yang belum dibayar ikut ditutup.
  UPDATE payment p SET payment_status = 'Expired'
  FROM booking b
  WHERE b.booking_id = p.booking_id AND p.payment_status = 'Unpaid' AND b.booking_status IN ('Expired', 'Cancelled', 'Rejected');

  UPDATE booking SET booking_status = 'Active'
  WHERE booking_status = 'Confirmed' AND date_initiation <= current_date;
  GET DIAGNOSTICS activated = ROW_COUNT;

  UPDATE booking SET booking_status = 'Completed'
  WHERE booking_status = 'Active' AND end_date <= current_date;
  GET DIAGNOSTICS completed = ROW_COUNT;

  RETURN NEXT;
END
$$;


--
-- Name: realkost_append_only(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('realkost.allow_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Tabel % hanya boleh ditambah, tidak boleh diubah atau dihapus.', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END
$$;


--
-- Name: realkost_audit(text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_audit(p_action text, p_target_type text, p_target_id text, p_details jsonb) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  t text := realkost_actor_type();
BEGIN
  INSERT INTO audit_log (actor_type, actor_id, action, target_type, target_id, details)
  VALUES (t, CASE WHEN t IN ('system', 'unknown') THEN NULL ELSE realkost_actor_id() END,
          p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb));
END
$$;


--
-- Name: realkost_block_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_block_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE % tidak diizinkan; gunakan DELETE agar email_registry tetap sinkron.', TG_TABLE_NAME;
END
$$;


--
-- Name: realkost_booking_after_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_booking_after_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  t text := realkost_actor_type();
BEGIN
  IF TG_OP = 'INSERT' OR NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    INSERT INTO booking_event (booking_id, from_status, to_status, actor_type, actor_id, note)
    VALUES (NEW.booking_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.booking_status END, NEW.booking_status,
            t, CASE WHEN t IN ('system', 'unknown') THEN NULL ELSE realkost_actor_id() END,
            CASE NEW.booking_status WHEN 'Rejected' THEN NEW.decision_note WHEN 'Cancelled' THEN NEW.cancel_reason END);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    -- Kamar ditempati selama booking aktif.
    IF NEW.booking_status = 'Active' THEN
      UPDATE room SET room_status = 'Occupied' WHERE room_id = NEW.room_id AND room_status <> 'Occupied';
    ELSIF NEW.booking_status = 'Completed' THEN
      UPDATE room SET room_status = 'Available'
      WHERE room_id = NEW.room_id AND room_status = 'Occupied'
        AND NOT EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id AND b.booking_id <> NEW.booking_id
                          AND b.booking_status = 'Active');
    ELSIF NEW.booking_status = 'Confirmed' THEN
      -- Kamar sudah pasti dipesan: permintaan lain yang tanggalnya beririsan otomatis ditolak.
      UPDATE booking SET booking_status = 'Rejected',
                         decision_note = 'Kamar sudah dipesan penyewa lain untuk tanggal tersebut.'
      WHERE room_id = NEW.room_id AND booking_status = 'Pending' AND booking_id <> NEW.booking_id
        AND daterange(date_initiation, end_date, '[)') && daterange(NEW.date_initiation, NEW.end_date, '[)');
    END IF;
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: realkost_booking_before_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_booking_before_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  actor text := realkost_actor_type();
  r record;
  open_count integer;
BEGIN
  IF actor = 'customer' THEN
    IF realkost_actor_id() IS DISTINCT FROM NEW.cust_id THEN
      RAISE EXCEPTION 'Booking hanya bisa dibuat atas nama sendiri.' USING ERRCODE = 'P0001';
    END IF;
  ELSIF actor <> 'system' THEN
    RAISE EXCEPTION 'Booking hanya bisa dibuat oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.booking_status IS DISTINCT FROM 'Pending' THEN
    RAISE EXCEPTION 'Booking baru harus berstatus Pending.' USING ERRCODE = 'P0001';
  END IF;

  -- Kunci baris kamar agar status kamar tidak berubah di tengah pengajuan.
  SELECT rm.room_status, rm.deleted_at AS room_deleted, rm.monthly_price, rm.min_rent_months,
         h.listing_status, h.deleted_at AS house_deleted, o.account_status AS owner_status, o.deleted_at AS owner_deleted
    INTO r
  FROM room rm
  JOIN boardinghouse h ON h.b_house_id = rm.b_house_id
  JOIN owner o ON o.owner_id = h.owner_id
  WHERE rm.room_id = NEW.room_id
  FOR SHARE OF rm;

  IF NOT FOUND OR r.room_deleted IS NOT NULL OR r.house_deleted IS NOT NULL
     OR r.listing_status <> 'approved' OR r.owner_status <> 'Active' OR r.owner_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'Kamar ini tidak tersedia untuk dipesan.' USING ERRCODE = 'P0001';
  END IF;
  IF r.room_status <> 'Available' THEN
    RAISE EXCEPTION 'Kamar ini sedang tidak tersedia.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM customer WHERE cust_id = NEW.cust_id AND account_status = 'Active' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Akun penyewa tidak aktif.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.date_initiation < current_date OR NEW.date_initiation > current_date + 180 THEN
    RAISE EXCEPTION 'Tanggal mulai harus antara hari ini dan 180 hari ke depan.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.rent_duration < r.min_rent_months THEN
    RAISE EXCEPTION 'Durasi sewa minimal kamar ini % bulan.', r.min_rent_months USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO open_count FROM booking
  WHERE cust_id = NEW.cust_id AND booking_status IN ('Pending', 'AwaitingPayment');
  IF open_count >= 3 THEN
    RAISE EXCEPTION 'Maksimal 3 pengajuan booking yang masih berjalan.' USING ERRCODE = 'P0001';
  END IF;

  -- Nilai yang tidak boleh ditentukan klien.
  NEW.booking_date      := current_date;
  NEW.end_date          := (NEW.date_initiation + NEW.rent_duration * interval '1 month')::date;
  NEW.price_per_month   := r.monthly_price;
  NEW.total_price       := r.monthly_price * NEW.rent_duration;
  NEW.decided_at        := NULL;
  NEW.decision_note     := NULL;
  NEW.payment_due_at    := NULL;
  NEW.cancelled_at      := NULL;
  NEW.cancel_reason     := NULL;
  NEW.status_changed_at := now();
  RETURN NEW;
END
$$;


--
-- Name: realkost_booking_before_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_booking_before_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: realkost_check_email_registry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_check_email_registry() RETURNS trigger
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


--
-- Name: realkost_check_facility_type(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_check_facility_type() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  expected text := CASE TG_TABLE_NAME WHEN 'house_facility' THEN 'Public' ELSE 'Room' END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM facility WHERE facility_id = NEW.facility_id AND facility_type = expected) THEN
    RAISE EXCEPTION 'Fasilitas % bukan fasilitas %.', NEW.facility_id,
      CASE expected WHEN 'Public' THEN 'umum' ELSE 'kamar' END USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_guard_last_super_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_guard_last_super_admin() RETURNS trigger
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


--
-- Name: realkost_invalidate_tokens_on_email_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_invalidate_tokens_on_email_change() RETURNS trigger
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


--
-- Name: realkost_is_valid_email(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_is_valid_email(e text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT e = lower(btrim(e))
     AND length(e) BETWEEN 6 AND 100
     AND e ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
$_$;


--
-- Name: realkost_listing_audit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_listing_audit() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM realkost_audit('listing.create', 'listing', NEW.b_house_id, jsonb_build_object('owner_id', NEW.owner_id));
  ELSIF NEW.listing_status IS DISTINCT FROM OLD.listing_status THEN
    PERFORM realkost_audit('listing.status_change', 'listing', NEW.b_house_id,
      jsonb_build_object('from', OLD.listing_status, 'to', NEW.listing_status, 'note', NEW.moderation_note));
  ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    PERFORM realkost_audit('listing.delete', 'listing', NEW.b_house_id, '{}'::jsonb);
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: realkost_listing_before_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_listing_before_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.listing_status <> 'draft' AND realkost_actor_type() <> 'system' THEN
    RAISE EXCEPTION 'Listing baru harus berstatus draft.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_listing_before_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_listing_before_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  actor text := realkost_actor_type();
  content_changed boolean :=
       NEW.place_name IS DISTINCT FROM OLD.place_name
    OR NEW.address    IS DISTINCT FROM OLD.address
    OR NEW.city       IS DISTINCT FROM OLD.city
    OR NEW.district   IS DISTINCT FROM OLD.district
    OR NEW.house_type IS DISTINCT FROM OLD.house_type
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.rules      IS DISTINCT FROM OLD.rules
    OR NEW.extra_info IS DISTINCT FROM OLD.extra_info;
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Pemilik listing tidak bisa dipindahkan.' USING ERRCODE = 'P0001';
  END IF;

  IF content_changed AND actor = 'admin' THEN
    RAISE EXCEPTION 'Moderator tidak boleh mengubah isi listing.' USING ERRCODE = 'P0001';
  END IF;

  -- Isi diubah saat sudah tayang/ditangguhkan: wajib ditinjau ulang (cegah ganti isi setelah disetujui).
  IF content_changed AND NEW.listing_status = OLD.listing_status THEN
    IF OLD.listing_status = 'approved' THEN
      NEW.listing_status := 'pending_review';
    ELSIF OLD.listing_status = 'suspended' THEN
      RAISE EXCEPTION 'Listing yang ditangguhkan tidak bisa diubah. Hubungi tim RealKost.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.listing_status IS DISTINCT FROM OLD.listing_status THEN
    IF NOT (
         (OLD.listing_status = 'draft'          AND NEW.listing_status = 'pending_review' AND actor IN ('owner', 'system'))
      OR (OLD.listing_status = 'rejected'       AND NEW.listing_status = 'pending_review' AND actor IN ('owner', 'system'))
      OR (OLD.listing_status = 'pending_review' AND NEW.listing_status = 'draft'          AND actor IN ('owner', 'system'))
      OR (OLD.listing_status = 'approved'       AND NEW.listing_status = 'pending_review'
          AND (content_changed OR current_setting('realkost.photo_change', true) = 'on'))
      OR (OLD.listing_status = 'pending_review' AND NEW.listing_status IN ('approved', 'rejected') AND actor IN ('admin', 'system'))
      OR (OLD.listing_status = 'approved'       AND NEW.listing_status = 'suspended'      AND actor IN ('admin', 'system'))
      OR (OLD.listing_status = 'suspended'      AND NEW.listing_status = 'approved'       AND actor IN ('admin', 'system'))
    ) THEN
      RAISE EXCEPTION 'Perubahan status listing % → % tidak diizinkan untuk %.',
        OLD.listing_status, NEW.listing_status, actor USING ERRCODE = 'P0001';
    END IF;

    IF NEW.listing_status = 'pending_review' THEN
      NEW.submitted_at := now();
      NEW.moderation_note := NULL;
    ELSIF NEW.listing_status IN ('approved', 'rejected', 'suspended') THEN
      NEW.reviewed_at := now();
      NEW.reviewed_by := CASE WHEN actor = 'admin' THEN realkost_actor_id() ELSE NULL END;
      IF NEW.listing_status = 'approved' THEN NEW.moderation_note := NULL; END IF;
    END IF;
  END IF;

  -- Hapus (soft delete) hanya oleh pemilik, dan hanya bila tidak ada booking yang masih berjalan.
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF EXISTS (SELECT 1 FROM room r JOIN booking b ON b.room_id = r.room_id
               WHERE r.b_house_id = NEW.b_house_id
                 AND b.booking_status IN ('Pending', 'AwaitingPayment', 'Confirmed', 'Active')) THEN
      RAISE EXCEPTION 'Listing masih punya booking yang berjalan.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_next_id(regclass); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_next_id(seq regclass) RETURNS character varying
    LANGUAGE sql
    AS $$
  SELECT lpad(v::text, greatest(3, length(v::text)), '0')::varchar
  FROM nextval(seq) AS v
$$;


--
-- Name: FUNCTION realkost_next_id(seq regclass); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.realkost_next_id(seq regclass) IS 'ID varchar terformat dari sequence: 001, 002, ..., 999, 1000. Maks 10 digit (MAXVALUE sequence).';


--
-- Name: realkost_payment_before_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_payment_before_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: realkost_payment_before_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_payment_before_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  actor text := realkost_actor_type();
BEGIN
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.payment_total IS DISTINCT FROM OLD.payment_total
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR (OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id) THEN
    RAISE EXCEPTION 'Data inti pembayaran tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
    IF NOT (
         (OLD.payment_status = 'Unpaid' AND NEW.payment_status IN ('Paid', 'Failed', 'Expired') AND actor = 'system')
      OR (OLD.payment_status = 'Unpaid' AND NEW.payment_status = 'Cancelled' AND actor IN ('system', 'customer'))
      OR (OLD.payment_status = 'Paid'   AND NEW.payment_status = 'Refunded' AND actor = 'system')
    ) THEN
      RAISE EXCEPTION 'Perubahan status pembayaran % → % tidak diizinkan untuk %.',
        OLD.payment_status, NEW.payment_status, actor USING ERRCODE = 'P0001';
    END IF;
    IF NEW.payment_status = 'Paid' THEN
      NEW.paid_at := coalesce(NEW.paid_at, now());
      NEW.payment_date := coalesce(NEW.payment_date, current_date);
    END IF;
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_photo_after_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_photo_after_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM set_config('realkost.photo_change', 'on', true);
  UPDATE boardinghouse SET listing_status = 'pending_review'
  WHERE b_house_id = NEW.b_house_id AND listing_status = 'approved';
  PERFORM set_config('realkost.photo_change', '', true);
  RETURN NULL;
END
$$;


--
-- Name: realkost_photo_before_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_photo_before_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (SELECT count(*) FROM roomphoto WHERE b_house_id = NEW.b_house_id AND deleted_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'Maksimal 20 foto per kos.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.room_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM room WHERE room_id = NEW.room_id AND b_house_id = NEW.b_house_id) THEN
    RAISE EXCEPTION 'Kamar foto bukan milik kos ini.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_review_before_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_review_before_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  b record;
BEGIN
  IF realkost_actor_type() = 'customer' AND realkost_actor_id() IS DISTINCT FROM NEW.cust_id THEN
    RAISE EXCEPTION 'Ulasan hanya bisa ditulis atas nama sendiri.' USING ERRCODE = 'P0001';
  ELSIF realkost_actor_type() NOT IN ('customer', 'system') THEN
    RAISE EXCEPTION 'Ulasan hanya bisa ditulis oleh penyewa.' USING ERRCODE = 'P0001';
  END IF;

  SELECT bk.cust_id, bk.booking_status, bk.end_date, r.b_house_id INTO b
  FROM booking bk JOIN room r ON r.room_id = bk.room_id WHERE bk.booking_id = NEW.booking_id;
  IF NOT FOUND OR b.cust_id <> NEW.cust_id THEN
    RAISE EXCEPTION 'Booking ini bukan milikmu.' USING ERRCODE = 'P0001';
  END IF;
  IF b.booking_status <> 'Completed' OR b.end_date > current_date THEN
    RAISE EXCEPTION 'Ulasan bisa ditulis setelah masa sewa selesai.' USING ERRCODE = 'P0001';
  END IF;

  NEW.b_house_id       := b.b_house_id;
  NEW.review_date      := now();
  NEW.review_status    := 'published';
  NEW.owner_reply      := NULL;
  NEW.owner_replied_at := NULL;
  NEW.moderation_note  := NULL;
  NEW.moderated_by     := NULL;
  NEW.moderated_at     := NULL;
  RETURN NEW;
END
$$;


--
-- Name: realkost_review_before_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_review_before_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  actor text := realkost_actor_type();
  house_owner text;
BEGIN
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.cust_id IS DISTINCT FROM OLD.cust_id
     OR NEW.b_house_id IS DISTINCT FROM OLD.b_house_id OR NEW.rating IS DISTINCT FROM OLD.rating
     OR NEW.comment IS DISTINCT FROM OLD.comment OR NEW.review_date IS DISTINCT FROM OLD.review_date THEN
    RAISE EXCEPTION 'Isi ulasan tidak bisa diubah setelah dikirim.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.owner_reply IS DISTINCT FROM OLD.owner_reply THEN
    SELECT owner_id INTO house_owner FROM boardinghouse WHERE b_house_id = NEW.b_house_id;
    IF NOT (actor = 'owner' AND realkost_actor_id() = house_owner) THEN
      RAISE EXCEPTION 'Hanya pemilik kos yang bisa membalas ulasan.' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.owner_reply IS NOT NULL THEN
      RAISE EXCEPTION 'Ulasan ini sudah dibalas.' USING ERRCODE = 'P0001';
    END IF;
    NEW.owner_replied_at := now();
  END IF;

  IF NEW.review_status IS DISTINCT FROM OLD.review_status OR NEW.moderation_note IS DISTINCT FROM OLD.moderation_note THEN
    IF actor NOT IN ('admin', 'system') THEN
      RAISE EXCEPTION 'Hanya moderator yang bisa memoderasi ulasan.' USING ERRCODE = 'P0001';
    END IF;
    NEW.moderated_at := now();
    NEW.moderated_by := CASE WHEN actor = 'admin' THEN realkost_actor_id() END;
    IF NEW.review_status = 'published' THEN NEW.moderation_note := NULL; END IF;
    PERFORM realkost_audit('review.' || CASE NEW.review_status WHEN 'hidden' THEN 'hide' ELSE 'publish' END,
      'review', NEW.review_id, jsonb_build_object('note', NEW.moderation_note));
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_review_report_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_review_report_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF realkost_actor_type() <> NEW.reporter_type OR realkost_actor_id() IS DISTINCT FROM NEW.reporter_id THEN
      RAISE EXCEPTION 'Laporan hanya bisa dibuat atas nama sendiri.' USING ERRCODE = 'P0001';
    END IF;
    NEW.report_status := 'open';
    NEW.resolved_by := NULL; NEW.resolved_at := NULL; NEW.resolution_note := NULL;
    RETURN NEW;
  END IF;
  IF NEW.review_id IS DISTINCT FROM OLD.review_id OR NEW.reporter_type IS DISTINCT FROM OLD.reporter_type
     OR NEW.reporter_id IS DISTINCT FROM OLD.reporter_id OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.details IS DISTINCT FROM OLD.details OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Isi laporan tidak bisa diubah.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.report_status IS DISTINCT FROM OLD.report_status THEN
    IF realkost_actor_type() NOT IN ('admin', 'system') OR OLD.report_status <> 'open' THEN
      RAISE EXCEPTION 'Laporan hanya bisa ditutup sekali oleh moderator.' USING ERRCODE = 'P0001';
    END IF;
    NEW.resolved_at := now();
    NEW.resolved_by := CASE WHEN realkost_actor_type() = 'admin' THEN realkost_actor_id() END;
    PERFORM realkost_audit('review_report.' || NEW.report_status, 'review_report', NEW.report_id::text,
      jsonb_build_object('review_id', NEW.review_id, 'note', NEW.resolution_note));
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_room_before_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_room_before_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.b_house_id IS DISTINCT FROM OLD.b_house_id THEN
    RAISE EXCEPTION 'Kamar tidak bisa dipindah ke kos lain.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.room_status IS DISTINCT FROM OLD.room_status AND NEW.room_status <> 'Occupied'
     AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id AND b.booking_status = 'Active') THEN
    RAISE EXCEPTION 'Kamar masih ditempati penyewa dengan booking aktif.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.room_status IS DISTINCT FROM OLD.room_status AND NEW.room_status = 'Unavailable'
     AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id
                   AND b.booking_status IN ('AwaitingPayment', 'Confirmed')) THEN
    RAISE EXCEPTION 'Kamar punya booking yang sudah diterima. Selesaikan dulu sebelum menutup kamar.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = NEW.room_id
                   AND b.booking_status IN ('Pending', 'AwaitingPayment', 'Confirmed', 'Active')) THEN
    RAISE EXCEPTION 'Kamar masih punya booking yang berjalan.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: realkost_sync_email_registry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_sync_email_registry() RETURNS trigger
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


--
-- Name: realkost_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realkost_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;


--
-- Name: set_default_rent_duration(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_default_rent_duration() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
	if new.rent_duration is null then
		new.rent_duration := 3;
		end if;
return new;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: admin; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin (
    admin_id character varying(10) NOT NULL,
    admin_email character varying(100) NOT NULL,
    admin_name character varying(100) NOT NULL,
    admin_password character varying(255) NOT NULL,
    admin_role character varying(20) NOT NULL,
    account_status character varying(20) DEFAULT 'Active'::character varying NOT NULL,
    suspended_at timestamp with time zone,
    suspension_reason character varying(500),
    failed_login_count smallint DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    password_changed_at timestamp with time zone,
    created_by character varying(10),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT admin_account_status_chk CHECK (((account_status)::text = ANY ((ARRAY['Active'::character varying, 'Suspended'::character varying])::text[]))),
    CONSTRAINT admin_email_format_chk CHECK (public.realkost_is_valid_email((admin_email)::text)),
    CONSTRAINT admin_failed_login_chk CHECK ((failed_login_count >= 0)),
    CONSTRAINT admin_name_chk CHECK ((btrim((admin_name)::text) <> ''::text)),
    CONSTRAINT admin_password_hashed_chk CHECK (((admin_password)::text ~~ '$argon2id$%'::text)),
    CONSTRAINT admin_role_chk CHECK (((admin_role)::text = ANY ((ARRAY['super_admin'::character varying, 'moderator'::character varying])::text[]))),
    CONSTRAINT admin_suspended_chk CHECK ((((account_status)::text <> 'Suspended'::text) OR (suspended_at IS NOT NULL)))
);


--
-- Name: TABLE admin; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.admin IS 'Akun internal. super_admin: semua wewenang. moderator: verifikasi listing, moderasi ulasan, laporan. Super Admin pertama dibuat lewat skrip CLI, bukan lewat migrasi (tidak ada password bawaan).';


--
-- Name: admin_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.admin_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: admin_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.admin_id_seq OWNED BY public.admin.admin_id;


--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    audit_id bigint NOT NULL,
    actor_type character varying(10) NOT NULL,
    actor_id character varying(10),
    action character varying(60) NOT NULL,
    target_type character varying(30) NOT NULL,
    target_id character varying(40),
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_log_action_chk CHECK (((action)::text ~ '^[a-z_]+(\.[a-z_]+)+$'::text)),
    CONSTRAINT audit_log_actor_type_chk CHECK (((actor_type)::text = ANY ((ARRAY['customer'::character varying, 'owner'::character varying, 'admin'::character varying, 'system'::character varying, 'unknown'::character varying])::text[])))
);


--
-- Name: audit_log_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ALTER COLUMN audit_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.audit_log_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_session (
    session_id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash bytea NOT NULL,
    csrf_token character varying(64) NOT NULL,
    account_type character varying(10) NOT NULL,
    account_id character varying(10) NOT NULL,
    remember_me boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoke_reason character varying(20),
    ip_address inet,
    user_agent character varying(400),
    CONSTRAINT auth_session_csrf_chk CHECK ((length((csrf_token)::text) >= 43)),
    CONSTRAINT auth_session_expiry_chk CHECK ((expires_at > created_at)),
    CONSTRAINT auth_session_reason_chk CHECK (((revoke_reason)::text = ANY ((ARRAY['logout'::character varying, 'logout_all'::character varying, 'password_changed'::character varying, 'suspended'::character varying, 'rotated'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT auth_session_revoked_chk CHECK (((revoked_at IS NULL) = (revoke_reason IS NULL))),
    CONSTRAINT auth_session_token_hash_chk CHECK ((octet_length(token_hash) = 32))
);


--
-- Name: auth_token; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_token (
    token_id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash bytea NOT NULL,
    purpose character varying(20) NOT NULL,
    account_type character varying(10) NOT NULL,
    account_id character varying(10) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    CONSTRAINT auth_token_expiry_chk CHECK ((expires_at > created_at)),
    CONSTRAINT auth_token_purpose_chk CHECK (((purpose)::text = ANY ((ARRAY['verify_email'::character varying, 'reset_password'::character varying])::text[]))),
    CONSTRAINT auth_token_token_hash_chk CHECK ((octet_length(token_hash) = 32)),
    CONSTRAINT auth_token_used_chk CHECK (((used_at IS NULL) OR (used_at >= created_at)))
);


--
-- Name: boardinghouse; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.boardinghouse (
    b_house_id character varying(10) NOT NULL,
    address character varying(200) NOT NULL,
    description text,
    place_name character varying(100) NOT NULL,
    owner_id character varying(10) NOT NULL,
    house_type character varying(20),
    city character varying(100),
    district character varying(100),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    listing_status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    rules text,
    extra_info text,
    submitted_at timestamp with time zone,
    reviewed_at timestamp with time zone,
    reviewed_by character varying(10),
    moderation_note text,
    CONSTRAINT boardinghouse_addr_len_chk CHECK (((length(btrim((address)::text)) >= 5) AND (length(btrim((address)::text)) <= 200))),
    CONSTRAINT boardinghouse_complete_chk CHECK ((((listing_status)::text = 'draft'::text) OR ((city IS NOT NULL) AND (district IS NOT NULL) AND (house_type IS NOT NULL) AND (description IS NOT NULL)))),
    CONSTRAINT boardinghouse_desc_len_chk CHECK (((description IS NULL) OR (length(description) <= 5000))),
    CONSTRAINT boardinghouse_house_type_check CHECK (((house_type)::text = ANY (ARRAY[('Putra'::character varying)::text, ('Putri'::character varying)::text, ('Campur'::character varying)::text]))),
    CONSTRAINT boardinghouse_info_len_chk CHECK (((extra_info IS NULL) OR (length(extra_info) <= 3000))),
    CONSTRAINT boardinghouse_name_len_chk CHECK (((length(btrim((place_name)::text)) >= 3) AND (length(btrim((place_name)::text)) <= 100))),
    CONSTRAINT boardinghouse_note_chk CHECK ((((listing_status)::text <> ALL ((ARRAY['rejected'::character varying, 'suspended'::character varying])::text[])) OR (COALESCE(length(btrim(moderation_note)), 0) >= 5))),
    CONSTRAINT boardinghouse_rules_len_chk CHECK (((rules IS NULL) OR (length(rules) <= 3000))),
    CONSTRAINT boardinghouse_status_chk CHECK (((listing_status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'approved'::character varying, 'rejected'::character varying, 'suspended'::character varying])::text[])))
);


--
-- Name: boardinghouse_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.boardinghouse_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: boardinghouse_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.boardinghouse_id_seq OWNED BY public.boardinghouse.b_house_id;


--
-- Name: booking; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking (
    booking_id character varying(10) NOT NULL,
    room_id character varying(10) NOT NULL,
    cust_id character varying(10) NOT NULL,
    booking_date date NOT NULL,
    date_initiation date NOT NULL,
    rent_duration integer NOT NULL,
    booking_status character varying(50) NOT NULL,
    total_price numeric(12,2) NOT NULL,
    end_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    price_per_month numeric(12,2) NOT NULL,
    request_note text,
    decided_at timestamp with time zone,
    decision_note text,
    payment_due_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancel_reason text,
    status_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_cancel_len_chk CHECK (((cancel_reason IS NULL) OR (length(cancel_reason) <= 500))),
    CONSTRAINT booking_decision_len_chk CHECK (((decision_note IS NULL) OR (length(decision_note) <= 500))),
    CONSTRAINT booking_due_chk CHECK ((((booking_status)::text <> 'AwaitingPayment'::text) OR (payment_due_at IS NOT NULL))),
    CONSTRAINT booking_duration_chk CHECK (((rent_duration >= 1) AND (rent_duration <= 36))),
    CONSTRAINT booking_end_date_chk CHECK ((end_date = ((date_initiation + ((rent_duration)::double precision * '1 mon'::interval)))::date)),
    CONSTRAINT booking_note_len_chk CHECK (((request_note IS NULL) OR (length(request_note) <= 500))),
    CONSTRAINT booking_price_chk CHECK (((total_price > (0)::numeric) AND (price_per_month > (0)::numeric) AND (total_price = (price_per_month * (rent_duration)::numeric)))),
    CONSTRAINT booking_reject_chk CHECK ((((booking_status)::text <> 'Rejected'::text) OR (COALESCE(length(btrim(decision_note)), 0) >= 5))),
    CONSTRAINT booking_status_chk CHECK (((booking_status)::text = ANY ((ARRAY['Pending'::character varying, 'AwaitingPayment'::character varying, 'Confirmed'::character varying, 'Active'::character varying, 'Completed'::character varying, 'Rejected'::character varying, 'Cancelled'::character varying, 'Expired'::character varying])::text[])))
);


--
-- Name: booking_event; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_event (
    event_id bigint NOT NULL,
    booking_id character varying(10) NOT NULL,
    from_status character varying(20),
    to_status character varying(20) NOT NULL,
    actor_type character varying(10) NOT NULL,
    actor_id character varying(10),
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: booking_event_event_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.booking_event ALTER COLUMN event_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.booking_event_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: booking_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.booking_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: booking_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.booking_id_seq OWNED BY public.booking.booking_id;


--
-- Name: customer; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer (
    cust_id character varying(10) NOT NULL,
    cust_email character varying(100) NOT NULL,
    cust_name character varying(100) NOT NULL,
    cust_phone_num character varying(20),
    cust_password character varying(255) NOT NULL,
    cust_gender character varying(20),
    url_ktp text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    email_verified_at timestamp with time zone,
    account_status character varying(20) DEFAULT 'Active'::character varying NOT NULL,
    suspended_at timestamp with time zone,
    suspension_reason character varying(500),
    failed_login_count smallint DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    password_changed_at timestamp with time zone,
    CONSTRAINT customer_account_status_chk CHECK (((account_status)::text = ANY ((ARRAY['Active'::character varying, 'Suspended'::character varying])::text[]))),
    CONSTRAINT customer_email_format_chk CHECK (public.realkost_is_valid_email((cust_email)::text)),
    CONSTRAINT customer_failed_login_chk CHECK ((failed_login_count >= 0)),
    CONSTRAINT customer_password_hashed_chk CHECK (((cust_password)::text ~~ '$argon2id$%'::text)),
    CONSTRAINT customer_suspended_chk CHECK ((((account_status)::text <> 'Suspended'::text) OR (suspended_at IS NOT NULL)))
);


--
-- Name: customer_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customer_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: customer_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.customer_id_seq OWNED BY public.customer.cust_id;


--
-- Name: customerreview; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customerreview (
    review_id character varying(50) NOT NULL,
    booking_id character varying(50) NOT NULL,
    cust_id character varying(50) NOT NULL,
    b_house_id character varying(50) NOT NULL,
    rating integer NOT NULL,
    comment text,
    review_date timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    review_status character varying(20) DEFAULT 'published'::character varying NOT NULL,
    owner_reply text,
    owner_replied_at timestamp with time zone,
    moderation_note text,
    moderated_by character varying(10),
    moderated_at timestamp with time zone,
    CONSTRAINT customerreview_comment_len_chk CHECK (((comment IS NULL) OR (length(comment) <= 2000))),
    CONSTRAINT customerreview_hidden_chk CHECK ((((review_status)::text <> 'hidden'::text) OR (COALESCE(length(btrim(moderation_note)), 0) >= 5))),
    CONSTRAINT customerreview_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT customerreview_reply_len_chk CHECK (((owner_reply IS NULL) OR ((length(btrim(owner_reply)) >= 2) AND (length(btrim(owner_reply)) <= 1000)))),
    CONSTRAINT customerreview_reply_time_chk CHECK (((owner_reply IS NULL) = (owner_replied_at IS NULL))),
    CONSTRAINT customerreview_status_chk CHECK (((review_status)::text = ANY ((ARRAY['published'::character varying, 'hidden'::character varying])::text[])))
);


--
-- Name: customerreview_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customerreview_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: customerreview_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.customerreview_id_seq OWNED BY public.customerreview.review_id;


--
-- Name: email_registry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_registry (
    email_normalized character varying(100) NOT NULL,
    account_type character varying(10) NOT NULL,
    account_id character varying(10) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_registry_email_chk CHECK (public.realkost_is_valid_email((email_normalized)::text)),
    CONSTRAINT email_registry_type_chk CHECK (((account_type)::text = ANY ((ARRAY['customer'::character varying, 'owner'::character varying, 'admin'::character varying])::text[])))
);


--
-- Name: TABLE email_registry; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.email_registry IS 'Indeks semua akun. Diisi HANYA oleh trigger pada customer/owner/admin. Aplikasi tidak menulis ke tabel ini secara langsung.';


--
-- Name: facility; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.facility (
    facility_id character varying(10) NOT NULL,
    facility_name character varying(100) NOT NULL,
    facility_type character varying(20) NOT NULL,
    CONSTRAINT facility_facility_type_check CHECK (((facility_type)::text = ANY (ARRAY[('Room'::character varying)::text, ('Public'::character varying)::text])))
);


--
-- Name: facility_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.facility_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: facility_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.facility_id_seq OWNED BY public.facility.facility_id;


--
-- Name: house_facility; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.house_facility (
    b_house_id character varying(10) NOT NULL,
    facility_id character varying(10) NOT NULL
);


--
-- Name: owner; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.owner (
    owner_id character varying(10) NOT NULL,
    owner_email character varying(100) NOT NULL,
    owner_name character varying(100) NOT NULL,
    owner_phone_num character varying(20),
    owner_password character varying(255) NOT NULL,
    bank_name character varying(50),
    bank_account_num character varying(50),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    email_verified_at timestamp with time zone,
    account_status character varying(20) DEFAULT 'Active'::character varying NOT NULL,
    suspended_at timestamp with time zone,
    suspension_reason character varying(500),
    failed_login_count smallint DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    password_changed_at timestamp with time zone,
    CONSTRAINT owner_account_status_chk CHECK (((account_status)::text = ANY ((ARRAY['Active'::character varying, 'Suspended'::character varying])::text[]))),
    CONSTRAINT owner_email_format_chk CHECK (public.realkost_is_valid_email((owner_email)::text)),
    CONSTRAINT owner_failed_login_chk CHECK ((failed_login_count >= 0)),
    CONSTRAINT owner_password_hashed_chk CHECK (((owner_password)::text ~~ '$argon2id$%'::text)),
    CONSTRAINT owner_suspended_chk CHECK ((((account_status)::text <> 'Suspended'::text) OR (suspended_at IS NOT NULL)))
);


--
-- Name: owner_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.owner_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: owner_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.owner_id_seq OWNED BY public.owner.owner_id;


--
-- Name: payment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment (
    payment_id character varying(10) NOT NULL,
    payment_date date,
    payment_total numeric(12,2) NOT NULL,
    payment_method character varying(50),
    payment_status character varying(50) NOT NULL,
    booking_id character varying(10) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    provider character varying(20) NOT NULL,
    order_id character varying(64),
    provider_transaction_id character varying(100),
    provider_status character varying(30),
    fraud_status character varying(20),
    payment_type character varying(40),
    snap_token character varying(200),
    redirect_url text,
    expires_at timestamp with time zone,
    paid_at timestamp with time zone,
    CONSTRAINT payment_order_chk CHECK ((((provider)::text = 'legacy'::text) OR (order_id IS NOT NULL))),
    CONSTRAINT payment_paid_chk CHECK ((((payment_status)::text <> 'Paid'::text) OR (paid_at IS NOT NULL) OR ((provider)::text = 'legacy'::text))),
    CONSTRAINT payment_provider_chk CHECK (((provider)::text = ANY ((ARRAY['legacy'::character varying, 'midtrans'::character varying])::text[]))),
    CONSTRAINT payment_status_chk CHECK (((payment_status)::text = ANY ((ARRAY['Unpaid'::character varying, 'Paid'::character varying, 'Failed'::character varying, 'Expired'::character varying, 'Cancelled'::character varying, 'Refunded'::character varying])::text[]))),
    CONSTRAINT payment_total_chk CHECK ((payment_total > (0)::numeric))
);


--
-- Name: payment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payment_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: payment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payment_id_seq OWNED BY public.payment.payment_id;


--
-- Name: payment_notification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_notification (
    notification_id bigint NOT NULL,
    provider character varying(20) NOT NULL,
    order_id character varying(64),
    transaction_id character varying(100),
    transaction_status character varying(30),
    status_code character varying(5),
    gross_amount character varying(30),
    signature_valid boolean NOT NULL,
    outcome character varying(30) NOT NULL,
    payload jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_notification_outcome_chk CHECK (((outcome)::text = ANY ((ARRAY['applied'::character varying, 'duplicate'::character varying, 'ignored'::character varying, 'rejected_signature'::character varying, 'rejected_amount'::character varying, 'unknown_order'::character varying, 'error'::character varying])::text[])))
);


--
-- Name: payment_notification_notification_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.payment_notification ALTER COLUMN notification_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.payment_notification_notification_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: realkost_migration; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.realkost_migration (
    name character varying(255) NOT NULL,
    "timestamp" character varying(255) NOT NULL
);


--
-- Name: realkost_migration_lock; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.realkost_migration_lock (
    id character varying(255) NOT NULL,
    is_locked integer DEFAULT 0 NOT NULL
);


--
-- Name: review_report; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.review_report (
    report_id bigint NOT NULL,
    review_id character varying(50) NOT NULL,
    reporter_type character varying(10) NOT NULL,
    reporter_id character varying(10) NOT NULL,
    reason character varying(20) NOT NULL,
    details text,
    report_status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    resolved_by character varying(10),
    resolved_at timestamp with time zone,
    resolution_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT review_report_details_chk CHECK (((details IS NULL) OR (length(details) <= 1000))),
    CONSTRAINT review_report_reason_chk CHECK (((reason)::text = ANY ((ARRAY['spam'::character varying, 'offensive'::character varying, 'false_info'::character varying, 'private_data'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT review_report_reporter_chk CHECK (((reporter_type)::text = ANY ((ARRAY['customer'::character varying, 'owner'::character varying])::text[]))),
    CONSTRAINT review_report_resolution_chk CHECK ((((report_status)::text = 'open'::text) = (resolved_at IS NULL))),
    CONSTRAINT review_report_status_chk CHECK (((report_status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying, 'dismissed'::character varying])::text[])))
);


--
-- Name: review_report_report_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.review_report ALTER COLUMN report_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.review_report_report_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: room; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room (
    room_id character varying(10) NOT NULL,
    b_house_id character varying(10) NOT NULL,
    monthly_price numeric(12,2) NOT NULL,
    room_status character varying(50) NOT NULL,
    room_floor integer,
    room_number character varying(20),
    room_size character varying(20),
    max_occupancy integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    min_rent_months smallint DEFAULT 1 NOT NULL,
    room_notes text,
    CONSTRAINT room_floor_chk CHECK (((room_floor IS NULL) OR ((room_floor >= '-5'::integer) AND (room_floor <= 100)))),
    CONSTRAINT room_min_rent_chk CHECK (((min_rent_months >= 1) AND (min_rent_months <= 24))),
    CONSTRAINT room_notes_len_chk CHECK (((room_notes IS NULL) OR (length(room_notes) <= 1000))),
    CONSTRAINT room_number_len_chk CHECK (((room_number IS NULL) OR ((length(btrim((room_number)::text)) >= 1) AND (length(btrim((room_number)::text)) <= 20)))),
    CONSTRAINT room_occupancy_chk CHECK (((max_occupancy >= 1) AND (max_occupancy <= 10))),
    CONSTRAINT room_price_chk CHECK (((monthly_price > (0)::numeric) AND (monthly_price <= (100000000)::numeric))),
    CONSTRAINT room_status_chk CHECK (((room_status)::text = ANY ((ARRAY['Available'::character varying, 'Occupied'::character varying, 'Unavailable'::character varying])::text[])))
);


--
-- Name: room_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.room_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: room_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.room_id_seq OWNED BY public.room.room_id;


--
-- Name: roomfacility; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roomfacility (
    room_id character varying(50) CONSTRAINT room_facility_room_id_not_null NOT NULL,
    facility_id character varying(50) CONSTRAINT room_facility_facility_id_not_null NOT NULL,
    total_facility integer DEFAULT 1
);


--
-- Name: roomphoto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roomphoto (
    photo_id integer NOT NULL,
    b_house_id character varying(50) NOT NULL,
    room_id character varying(50),
    photo_url text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    sort_order smallint DEFAULT 0 NOT NULL,
    storage_key character varying(200),
    thumb_url text,
    width integer,
    height integer,
    CONSTRAINT roomphoto_size_chk CHECK ((((width IS NULL) = (height IS NULL)) AND ((width IS NULL) OR ((width > 0) AND (height > 0))))),
    CONSTRAINT roomphoto_sort_chk CHECK (((sort_order >= 0) AND (sort_order <= 99)))
);


--
-- Name: roomphoto_photo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.roomphoto_photo_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: roomphoto_photo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.roomphoto_photo_id_seq OWNED BY public.roomphoto.photo_id;


--
-- Name: admin admin_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin ALTER COLUMN admin_id SET DEFAULT public.realkost_next_id('public.admin_id_seq'::regclass);


--
-- Name: boardinghouse b_house_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boardinghouse ALTER COLUMN b_house_id SET DEFAULT public.realkost_next_id('public.boardinghouse_id_seq'::regclass);


--
-- Name: booking booking_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking ALTER COLUMN booking_id SET DEFAULT public.realkost_next_id('public.booking_id_seq'::regclass);


--
-- Name: customer cust_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer ALTER COLUMN cust_id SET DEFAULT public.realkost_next_id('public.customer_id_seq'::regclass);


--
-- Name: customerreview review_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview ALTER COLUMN review_id SET DEFAULT public.realkost_next_id('public.customerreview_id_seq'::regclass);


--
-- Name: facility facility_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.facility ALTER COLUMN facility_id SET DEFAULT public.realkost_next_id('public.facility_id_seq'::regclass);


--
-- Name: owner owner_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.owner ALTER COLUMN owner_id SET DEFAULT public.realkost_next_id('public.owner_id_seq'::regclass);


--
-- Name: payment payment_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment ALTER COLUMN payment_id SET DEFAULT public.realkost_next_id('public.payment_id_seq'::regclass);


--
-- Name: room room_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room ALTER COLUMN room_id SET DEFAULT public.realkost_next_id('public.room_id_seq'::regclass);


--
-- Name: roomphoto photo_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomphoto ALTER COLUMN photo_id SET DEFAULT nextval('public.roomphoto_photo_id_seq'::regclass);


--
-- Name: admin admin_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin
    ADD CONSTRAINT admin_pkey PRIMARY KEY (admin_id);


--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (audit_id);


--
-- Name: auth_session auth_session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_session
    ADD CONSTRAINT auth_session_pkey PRIMARY KEY (session_id);


--
-- Name: auth_session auth_session_token_hash_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_session
    ADD CONSTRAINT auth_session_token_hash_uq UNIQUE (token_hash);


--
-- Name: auth_token auth_token_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_token
    ADD CONSTRAINT auth_token_pkey PRIMARY KEY (token_id);


--
-- Name: auth_token auth_token_token_hash_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_token
    ADD CONSTRAINT auth_token_token_hash_uq UNIQUE (token_hash);


--
-- Name: boardinghouse boardinghouse_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boardinghouse
    ADD CONSTRAINT boardinghouse_pkey PRIMARY KEY (b_house_id);


--
-- Name: booking_event booking_event_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_event
    ADD CONSTRAINT booking_event_pkey PRIMARY KEY (event_id);


--
-- Name: booking booking_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking
    ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist (room_id WITH =, daterange(date_initiation, end_date, '[)'::text) WITH &&) WHERE (((booking_status)::text = ANY ((ARRAY['AwaitingPayment'::character varying, 'Confirmed'::character varying, 'Active'::character varying])::text[])));


--
-- Name: booking booking_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking
    ADD CONSTRAINT booking_pkey PRIMARY KEY (booking_id);


--
-- Name: customer customer_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer
    ADD CONSTRAINT customer_pkey PRIMARY KEY (cust_id);


--
-- Name: customerreview customerreview_booking_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview
    ADD CONSTRAINT customerreview_booking_id_key UNIQUE (booking_id);


--
-- Name: customerreview customerreview_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview
    ADD CONSTRAINT customerreview_pkey PRIMARY KEY (review_id);


--
-- Name: email_registry email_registry_account_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_registry
    ADD CONSTRAINT email_registry_account_uq UNIQUE (account_type, account_id);


--
-- Name: email_registry email_registry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_registry
    ADD CONSTRAINT email_registry_pkey PRIMARY KEY (email_normalized);


--
-- Name: facility facility_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_pkey PRIMARY KEY (facility_id);


--
-- Name: house_facility house_facility_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.house_facility
    ADD CONSTRAINT house_facility_pkey PRIMARY KEY (b_house_id, facility_id);


--
-- Name: owner owner_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.owner
    ADD CONSTRAINT owner_pkey PRIMARY KEY (owner_id);


--
-- Name: payment_notification payment_notification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_notification
    ADD CONSTRAINT payment_notification_pkey PRIMARY KEY (notification_id);


--
-- Name: payment payment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment
    ADD CONSTRAINT payment_pkey PRIMARY KEY (payment_id);


--
-- Name: realkost_migration_lock realkost_migration_lock_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.realkost_migration_lock
    ADD CONSTRAINT realkost_migration_lock_pkey PRIMARY KEY (id);


--
-- Name: realkost_migration realkost_migration_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.realkost_migration
    ADD CONSTRAINT realkost_migration_pkey PRIMARY KEY (name);


--
-- Name: review_report review_report_once_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_report
    ADD CONSTRAINT review_report_once_uq UNIQUE (review_id, reporter_type, reporter_id);


--
-- Name: review_report review_report_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_report
    ADD CONSTRAINT review_report_pkey PRIMARY KEY (report_id);


--
-- Name: roomfacility room_facility_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomfacility
    ADD CONSTRAINT room_facility_pkey PRIMARY KEY (room_id, facility_id);


--
-- Name: room room_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room
    ADD CONSTRAINT room_pkey PRIMARY KEY (room_id);


--
-- Name: roomphoto roomphoto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomphoto
    ADD CONSTRAINT roomphoto_pkey PRIMARY KEY (photo_id);


--
-- Name: admin_created_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX admin_created_by_idx ON public.admin USING btree (created_by);


--
-- Name: admin_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX admin_email_uq ON public.admin USING btree (admin_email);


--
-- Name: audit_log_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_actor_idx ON public.audit_log USING btree (actor_type, actor_id, created_at DESC);


--
-- Name: audit_log_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_target_idx ON public.audit_log USING btree (target_type, target_id, created_at DESC);


--
-- Name: audit_log_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_time_idx ON public.audit_log USING btree (created_at DESC);


--
-- Name: auth_session_account_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_session_account_active_idx ON public.auth_session USING btree (account_type, account_id) WHERE (revoked_at IS NULL);


--
-- Name: auth_session_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_session_expires_idx ON public.auth_session USING btree (expires_at);


--
-- Name: auth_token_account_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_token_account_open_idx ON public.auth_token USING btree (account_type, account_id, purpose) WHERE (used_at IS NULL);


--
-- Name: auth_token_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_token_expires_idx ON public.auth_token USING btree (expires_at);


--
-- Name: boardinghouse_owner_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boardinghouse_owner_id_idx ON public.boardinghouse USING btree (owner_id);


--
-- Name: boardinghouse_public_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boardinghouse_public_idx ON public.boardinghouse USING btree (city, district) WHERE (((listing_status)::text = 'approved'::text) AND (deleted_at IS NULL));


--
-- Name: boardinghouse_queue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boardinghouse_queue_idx ON public.boardinghouse USING btree (submitted_at) WHERE (((listing_status)::text = 'pending_review'::text) AND (deleted_at IS NULL));


--
-- Name: booking_cust_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_cust_id_idx ON public.booking USING btree (cust_id);


--
-- Name: booking_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_due_idx ON public.booking USING btree (payment_due_at) WHERE ((booking_status)::text = 'AwaitingPayment'::text);


--
-- Name: booking_event_booking_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_event_booking_idx ON public.booking_event USING btree (booking_id, created_at);


--
-- Name: booking_one_open_per_room_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX booking_one_open_per_room_uq ON public.booking USING btree (cust_id, room_id) WHERE ((booking_status)::text = ANY ((ARRAY['Pending'::character varying, 'AwaitingPayment'::character varying])::text[]));


--
-- Name: booking_room_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_room_id_idx ON public.booking USING btree (room_id);


--
-- Name: booking_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_status_idx ON public.booking USING btree (booking_status, room_id);


--
-- Name: customer_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_email_uq ON public.customer USING btree (cust_email);


--
-- Name: customerreview_b_house_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customerreview_b_house_id_idx ON public.customerreview USING btree (b_house_id);


--
-- Name: customerreview_cust_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customerreview_cust_id_idx ON public.customerreview USING btree (cust_id);


--
-- Name: customerreview_public_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customerreview_public_idx ON public.customerreview USING btree (b_house_id, created_at DESC) WHERE (((review_status)::text = 'published'::text) AND (deleted_at IS NULL));


--
-- Name: facility_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX facility_name_uq ON public.facility USING btree (lower(btrim((facility_name)::text)));


--
-- Name: house_facility_facility_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX house_facility_facility_idx ON public.house_facility USING btree (facility_id);


--
-- Name: owner_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX owner_email_uq ON public.owner USING btree (owner_email);


--
-- Name: payment_booking_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_booking_id_idx ON public.payment USING btree (booking_id);


--
-- Name: payment_notification_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_notification_order_idx ON public.payment_notification USING btree (order_id, received_at);


--
-- Name: payment_one_open_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payment_one_open_uq ON public.payment USING btree (booking_id) WHERE (((payment_status)::text = 'Unpaid'::text) AND ((provider)::text <> 'legacy'::text));


--
-- Name: payment_order_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payment_order_id_uq ON public.payment USING btree (order_id) WHERE (order_id IS NOT NULL);


--
-- Name: review_report_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX review_report_open_idx ON public.review_report USING btree (created_at) WHERE ((report_status)::text = 'open'::text);


--
-- Name: room_b_house_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_b_house_id_idx ON public.room USING btree (b_house_id);


--
-- Name: room_number_per_house_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX room_number_per_house_uq ON public.room USING btree (b_house_id, lower(btrim((room_number)::text))) WHERE ((deleted_at IS NULL) AND (room_number IS NOT NULL));


--
-- Name: roomfacility_facility_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX roomfacility_facility_id_idx ON public.roomfacility USING btree (facility_id);


--
-- Name: roomphoto_b_house_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX roomphoto_b_house_id_idx ON public.roomphoto USING btree (b_house_id);


--
-- Name: roomphoto_room_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX roomphoto_room_id_idx ON public.roomphoto USING btree (room_id);


--
-- Name: roomphoto_storage_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX roomphoto_storage_key_uq ON public.roomphoto USING btree (storage_key) WHERE (storage_key IS NOT NULL);


--
-- Name: admin admin_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER admin_block_truncate BEFORE TRUNCATE ON public.admin FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: admin admin_guard_last_super_admin; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER admin_guard_last_super_admin BEFORE DELETE OR UPDATE ON public.admin FOR EACH ROW EXECUTE FUNCTION public.realkost_guard_last_super_admin();


--
-- Name: admin admin_sync_email_registry; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER admin_sync_email_registry AFTER INSERT OR DELETE OR UPDATE OF admin_email, admin_id ON public.admin FOR EACH ROW EXECUTE FUNCTION public.realkost_sync_email_registry('admin', 'admin_id', 'admin_email');


--
-- Name: admin admin_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER admin_touch_updated_at BEFORE UPDATE ON public.admin FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: audit_log audit_log_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_log_append_only BEFORE DELETE OR UPDATE ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.realkost_append_only();


--
-- Name: audit_log audit_log_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_log_block_truncate BEFORE TRUNCATE ON public.audit_log FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: booking before_insert_booking; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER before_insert_booking BEFORE INSERT ON public.booking FOR EACH ROW EXECUTE FUNCTION public.set_default_rent_duration();


--
-- Name: boardinghouse boardinghouse_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER boardinghouse_audit AFTER INSERT OR UPDATE ON public.boardinghouse FOR EACH ROW EXECUTE FUNCTION public.realkost_listing_audit();


--
-- Name: boardinghouse boardinghouse_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER boardinghouse_before_insert BEFORE INSERT ON public.boardinghouse FOR EACH ROW EXECUTE FUNCTION public.realkost_listing_before_insert();


--
-- Name: boardinghouse boardinghouse_before_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER boardinghouse_before_update BEFORE UPDATE ON public.boardinghouse FOR EACH ROW EXECUTE FUNCTION public.realkost_listing_before_update();


--
-- Name: boardinghouse boardinghouse_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER boardinghouse_touch_updated_at BEFORE UPDATE ON public.boardinghouse FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: booking booking_after_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_after_change AFTER INSERT OR UPDATE ON public.booking FOR EACH ROW EXECUTE FUNCTION public.realkost_booking_after_change();


--
-- Name: booking booking_before_insert_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_before_insert_rules BEFORE INSERT ON public.booking FOR EACH ROW EXECUTE FUNCTION public.realkost_booking_before_insert();


--
-- Name: booking booking_before_update_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_before_update_rules BEFORE UPDATE ON public.booking FOR EACH ROW EXECUTE FUNCTION public.realkost_booking_before_update();


--
-- Name: booking booking_block_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_block_delete BEFORE DELETE ON public.booking FOR EACH ROW EXECUTE FUNCTION public.realkost_append_only();


--
-- Name: booking booking_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_block_truncate BEFORE TRUNCATE ON public.booking FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: booking_event booking_event_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_event_append_only BEFORE DELETE OR UPDATE ON public.booking_event FOR EACH ROW EXECUTE FUNCTION public.realkost_append_only();


--
-- Name: booking_event booking_event_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_event_block_truncate BEFORE TRUNCATE ON public.booking_event FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: booking booking_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_touch_updated_at BEFORE UPDATE ON public.booking FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: customer customer_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customer_block_truncate BEFORE TRUNCATE ON public.customer FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: customer customer_sync_email_registry; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customer_sync_email_registry AFTER INSERT OR DELETE OR UPDATE OF cust_email, cust_id ON public.customer FOR EACH ROW EXECUTE FUNCTION public.realkost_sync_email_registry('customer', 'cust_id', 'cust_email');


--
-- Name: customer customer_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customer_touch_updated_at BEFORE UPDATE ON public.customer FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: customerreview customerreview_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customerreview_before_insert BEFORE INSERT ON public.customerreview FOR EACH ROW EXECUTE FUNCTION public.realkost_review_before_insert();


--
-- Name: customerreview customerreview_before_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customerreview_before_update BEFORE UPDATE ON public.customerreview FOR EACH ROW EXECUTE FUNCTION public.realkost_review_before_update();


--
-- Name: customerreview customerreview_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customerreview_touch_updated_at BEFORE UPDATE ON public.customerreview FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: email_registry email_registry_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER email_registry_block_truncate BEFORE TRUNCATE ON public.email_registry FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: email_registry email_registry_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER email_registry_check BEFORE INSERT OR UPDATE ON public.email_registry FOR EACH ROW EXECUTE FUNCTION public.realkost_check_email_registry();


--
-- Name: email_registry email_registry_invalidate_tokens; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER email_registry_invalidate_tokens AFTER UPDATE OF email_normalized ON public.email_registry FOR EACH ROW WHEN (((old.email_normalized)::text IS DISTINCT FROM (new.email_normalized)::text)) EXECUTE FUNCTION public.realkost_invalidate_tokens_on_email_change();


--
-- Name: house_facility house_facility_type_chk; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER house_facility_type_chk BEFORE INSERT OR UPDATE ON public.house_facility FOR EACH ROW EXECUTE FUNCTION public.realkost_check_facility_type();


--
-- Name: owner owner_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER owner_block_truncate BEFORE TRUNCATE ON public.owner FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: owner owner_sync_email_registry; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER owner_sync_email_registry AFTER INSERT OR DELETE OR UPDATE OF owner_email, owner_id ON public.owner FOR EACH ROW EXECUTE FUNCTION public.realkost_sync_email_registry('owner', 'owner_id', 'owner_email');


--
-- Name: owner owner_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER owner_touch_updated_at BEFORE UPDATE ON public.owner FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: payment payment_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_before_insert BEFORE INSERT ON public.payment FOR EACH ROW EXECUTE FUNCTION public.realkost_payment_before_insert();


--
-- Name: payment payment_before_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_before_update BEFORE UPDATE ON public.payment FOR EACH ROW EXECUTE FUNCTION public.realkost_payment_before_update();


--
-- Name: payment payment_block_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_block_delete BEFORE DELETE ON public.payment FOR EACH ROW EXECUTE FUNCTION public.realkost_append_only();


--
-- Name: payment payment_block_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_block_truncate BEFORE TRUNCATE ON public.payment FOR EACH STATEMENT EXECUTE FUNCTION public.realkost_block_truncate();


--
-- Name: payment_notification payment_notification_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_notification_append_only BEFORE DELETE OR UPDATE ON public.payment_notification FOR EACH ROW EXECUTE FUNCTION public.realkost_append_only();


--
-- Name: payment payment_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_touch_updated_at BEFORE UPDATE ON public.payment FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: review_report review_report_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER review_report_guard BEFORE INSERT OR UPDATE ON public.review_report FOR EACH ROW EXECUTE FUNCTION public.realkost_review_report_guard();


--
-- Name: room room_before_update_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER room_before_update_rules BEFORE UPDATE ON public.room FOR EACH ROW EXECUTE FUNCTION public.realkost_room_before_update();


--
-- Name: room room_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER room_touch_updated_at BEFORE UPDATE ON public.room FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: roomfacility roomfacility_type_chk; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER roomfacility_type_chk BEFORE INSERT ON public.roomfacility FOR EACH ROW EXECUTE FUNCTION public.realkost_check_facility_type();


--
-- Name: roomphoto roomphoto_after_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER roomphoto_after_insert AFTER INSERT ON public.roomphoto FOR EACH ROW EXECUTE FUNCTION public.realkost_photo_after_insert();


--
-- Name: roomphoto roomphoto_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER roomphoto_before_insert BEFORE INSERT ON public.roomphoto FOR EACH ROW EXECUTE FUNCTION public.realkost_photo_before_insert();


--
-- Name: roomphoto roomphoto_touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER roomphoto_touch_updated_at BEFORE UPDATE ON public.roomphoto FOR EACH ROW EXECUTE FUNCTION public.realkost_touch_updated_at();


--
-- Name: admin admin_created_by_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin
    ADD CONSTRAINT admin_created_by_fk FOREIGN KEY (created_by) REFERENCES public.admin(admin_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: auth_session auth_session_account_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_session
    ADD CONSTRAINT auth_session_account_fk FOREIGN KEY (account_type, account_id) REFERENCES public.email_registry(account_type, account_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: auth_token auth_token_account_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_token
    ADD CONSTRAINT auth_token_account_fk FOREIGN KEY (account_type, account_id) REFERENCES public.email_registry(account_type, account_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: boardinghouse boardinghouse_reviewed_by_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boardinghouse
    ADD CONSTRAINT boardinghouse_reviewed_by_fk FOREIGN KEY (reviewed_by) REFERENCES public.admin(admin_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: booking_event booking_event_booking_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_event
    ADD CONSTRAINT booking_event_booking_fk FOREIGN KEY (booking_id) REFERENCES public.booking(booking_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: customerreview customerreview_moderated_by_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview
    ADD CONSTRAINT customerreview_moderated_by_fk FOREIGN KEY (moderated_by) REFERENCES public.admin(admin_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: boardinghouse fk_b_house_owner; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boardinghouse
    ADD CONSTRAINT fk_b_house_owner FOREIGN KEY (owner_id) REFERENCES public.owner(owner_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: booking fk_booking_room; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking
    ADD CONSTRAINT fk_booking_room FOREIGN KEY (room_id) REFERENCES public.room(room_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: booking fk_cust_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking
    ADD CONSTRAINT fk_cust_id FOREIGN KEY (cust_id) REFERENCES public.customer(cust_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payment fk_payment_booking; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment
    ADD CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id) REFERENCES public.booking(booking_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: roomphoto fk_photo_bhouse; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomphoto
    ADD CONSTRAINT fk_photo_bhouse FOREIGN KEY (b_house_id) REFERENCES public.boardinghouse(b_house_id) ON DELETE CASCADE;


--
-- Name: roomphoto fk_photo_room; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomphoto
    ADD CONSTRAINT fk_photo_room FOREIGN KEY (room_id) REFERENCES public.room(room_id) ON DELETE CASCADE;


--
-- Name: customerreview fk_review_bhouse; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview
    ADD CONSTRAINT fk_review_bhouse FOREIGN KEY (b_house_id) REFERENCES public.boardinghouse(b_house_id) ON DELETE RESTRICT;


--
-- Name: customerreview fk_review_booking; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview
    ADD CONSTRAINT fk_review_booking FOREIGN KEY (booking_id) REFERENCES public.booking(booking_id) ON DELETE RESTRICT;


--
-- Name: customerreview fk_review_cust; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customerreview
    ADD CONSTRAINT fk_review_cust FOREIGN KEY (cust_id) REFERENCES public.customer(cust_id) ON DELETE RESTRICT;


--
-- Name: roomfacility fk_rf_facility; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomfacility
    ADD CONSTRAINT fk_rf_facility FOREIGN KEY (facility_id) REFERENCES public.facility(facility_id) ON DELETE CASCADE;


--
-- Name: roomfacility fk_rf_room; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roomfacility
    ADD CONSTRAINT fk_rf_room FOREIGN KEY (room_id) REFERENCES public.room(room_id) ON DELETE CASCADE;


--
-- Name: room fk_room_boardinghouse; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room
    ADD CONSTRAINT fk_room_boardinghouse FOREIGN KEY (b_house_id) REFERENCES public.boardinghouse(b_house_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: house_facility house_facility_facility_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.house_facility
    ADD CONSTRAINT house_facility_facility_fk FOREIGN KEY (facility_id) REFERENCES public.facility(facility_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: house_facility house_facility_house_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.house_facility
    ADD CONSTRAINT house_facility_house_fk FOREIGN KEY (b_house_id) REFERENCES public.boardinghouse(b_house_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: review_report review_report_resolved_by_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_report
    ADD CONSTRAINT review_report_resolved_by_fk FOREIGN KEY (resolved_by) REFERENCES public.admin(admin_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: review_report review_report_review_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_report
    ADD CONSTRAINT review_report_review_fk FOREIGN KEY (review_id) REFERENCES public.customerreview(review_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--


