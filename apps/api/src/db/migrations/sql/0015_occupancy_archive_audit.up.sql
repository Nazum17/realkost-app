-- 0015: tipe kamar, arsip listing, sumber data properti, konsistensi status kamar, audit sebelum/sesudah.
--
--   * room.room_type             : nama tipe kamar (mis. "Kamar AC", "Kamar Non-AC") untuk statistik per tipe.
--   * boardinghouse.archived_at  : listing diarsipkan pemilik (pengganti hapus). Tidak tampil di marketplace dan
--     tidak bisa dipesan, tetapi sewa berjalan, tagihan, pembayaran, chat, dan pengaduan tetap berlaku.
--   * boardinghouse.archive_reason, source_note, source_url, simulated_fields: asal data properti nyata
--     (mis. Google Maps) dan bagian data yang masih simulasi demo (ditampilkan berlabel di UI).
--   * Perbaikan data: kamar dengan booking Active wajib berstatus Occupied.
--   * Audit dengan nilai sebelum/sesudah untuk perubahan listing, kamar, dan status booking.
--     Hanya kolom yang didaftarkan (whitelist) yang dicatat, jadi password/token tidak pernah masuk audit.

ALTER TABLE room ADD COLUMN room_type varchar(40);
ALTER TABLE room ADD CONSTRAINT room_type_len_chk CHECK (room_type IS NULL OR length(btrim(room_type)) BETWEEN 2 AND 40);

ALTER TABLE boardinghouse
  ADD COLUMN archived_at      timestamptz,
  ADD COLUMN archive_reason   text,
  ADD COLUMN source_note      text,
  ADD COLUMN source_url       text,
  ADD COLUMN simulated_fields text[] NOT NULL DEFAULT '{}';
ALTER TABLE boardinghouse
  ADD CONSTRAINT boardinghouse_archive_reason_chk CHECK (archive_reason IS NULL OR length(archive_reason) <= 500),
  ADD CONSTRAINT boardinghouse_source_note_chk CHECK (source_note IS NULL OR length(source_note) BETWEEN 5 AND 500),
  ADD CONSTRAINT boardinghouse_source_url_chk CHECK (source_url IS NULL OR (source_url ~ '^https://' AND length(source_url) <= 500)),
  ADD CONSTRAINT boardinghouse_simulated_fields_chk CHECK (
    simulated_fields <@ ARRAY['harga', 'kamar', 'kapasitas', 'fasilitas', 'tipe', 'deskripsi', 'aturan', 'deposit']::text[]);
COMMENT ON COLUMN boardinghouse.archived_at IS 'Diarsipkan pemilik: disembunyikan dari marketplace, riwayat & sewa berjalan tetap.';
COMMENT ON COLUMN boardinghouse.simulated_fields IS 'Bagian data yang masih simulasi demo (ditampilkan berlabel).';

-- Listing yang diarsipkan tidak bisa dipesan. Trigger terpisah, dijalankan sebelum aturan booking lain.
CREATE FUNCTION realkost_booking_archived_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM room r JOIN boardinghouse h ON h.b_house_id = r.b_house_id
             WHERE r.room_id = NEW.room_id AND h.archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Kos ini sudah tidak menerima pesanan.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER booking_before_insert_archived BEFORE INSERT ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_booking_archived_guard();

-- Perbaikan data: kamar yang punya booking Active selalu Occupied.
UPDATE room r SET room_status = 'Occupied'
WHERE r.room_status <> 'Occupied' AND r.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM booking b WHERE b.room_id = r.room_id AND b.booking_status = 'Active');

-- ---------------------------------------------------------------------
-- Audit sebelum/sesudah
-- ---------------------------------------------------------------------
-- Selisih dua baris (jsonb) hanya untuk kolom yang didaftarkan: {"kolom": {"from": .., "to": ..}}.
CREATE FUNCTION realkost_audit_changes(p_old jsonb, p_new jsonb, p_keys text[]) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_object_agg(k, jsonb_build_object('from', p_old -> k, 'to', p_new -> k)), '{}'::jsonb)
  FROM unnest(p_keys) AS k
  WHERE (p_old -> k) IS DISTINCT FROM (p_new -> k)
$$;

-- Teks panjang (deskripsi, aturan) dicatat sebagai panjang karakter saja agar audit tetap ringkas.
CREATE FUNCTION realkost_listing_audit_view(h boardinghouse) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'place_name', h.place_name, 'address', h.address, 'city', h.city, 'district', h.district,
    'house_type', h.house_type, 'deposit_amount', h.deposit_amount,
    'latitude', h.latitude, 'longitude', h.longitude,
    'description_length', length(h.description), 'rules_length', length(h.rules), 'extra_info_length', length(h.extra_info),
    'archived', h.archived_at IS NOT NULL, 'archive_reason', h.archive_reason)
$$;

CREATE FUNCTION realkost_listing_change_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ch jsonb := realkost_audit_changes(realkost_listing_audit_view(OLD), realkost_listing_audit_view(NEW),
    ARRAY['place_name', 'address', 'city', 'district', 'house_type', 'deposit_amount', 'latitude', 'longitude',
          'description_length', 'rules_length', 'extra_info_length', 'archived', 'archive_reason']);
BEGIN
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
    PERFORM realkost_audit('listing.archive', 'listing', NEW.b_house_id, jsonb_build_object('changes', ch, 'note', NEW.archive_reason));
  ELSIF NEW.archived_at IS NULL AND OLD.archived_at IS NOT NULL THEN
    PERFORM realkost_audit('listing.restore', 'listing', NEW.b_house_id, jsonb_build_object('changes', ch));
  ELSIF ch <> '{}'::jsonb THEN
    PERFORM realkost_audit('listing.update', 'listing', NEW.b_house_id, jsonb_build_object('changes', ch));
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER boardinghouse_change_audit AFTER UPDATE ON boardinghouse
  FOR EACH ROW EXECUTE FUNCTION realkost_listing_change_audit();

CREATE FUNCTION realkost_room_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  keys text[] := ARRAY['room_number', 'room_type', 'room_floor', 'room_size', 'monthly_price', 'room_status',
                       'max_occupancy', 'min_rent_months'];
  ch jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM realkost_audit('room.create', 'room', NEW.room_id, jsonb_build_object('listing_id', NEW.b_house_id,
      'changes', realkost_audit_changes('{}'::jsonb, to_jsonb(NEW), keys)));
  ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    PERFORM realkost_audit('room.delete', 'room', NEW.room_id, jsonb_build_object('listing_id', NEW.b_house_id));
  ELSE
    ch := realkost_audit_changes(to_jsonb(OLD), to_jsonb(NEW), keys);
    IF ch <> '{}'::jsonb THEN
      PERFORM realkost_audit('room.update', 'room', NEW.room_id, jsonb_build_object('listing_id', NEW.b_house_id, 'changes', ch));
    END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER room_change_audit AFTER INSERT OR UPDATE ON room
  FOR EACH ROW EXECUTE FUNCTION realkost_room_audit();

CREATE FUNCTION realkost_booking_status_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    PERFORM realkost_audit('booking.status_change', 'booking', NEW.booking_id, jsonb_build_object(
      'room_id', NEW.room_id,
      'changes', jsonb_build_object('booking_status', jsonb_build_object('from', OLD.booking_status, 'to', NEW.booking_status)),
      'note', coalesce(CASE NEW.booking_status WHEN 'Rejected' THEN NEW.decision_note WHEN 'Cancelled' THEN NEW.cancel_reason END, NULL)));
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER booking_status_audit AFTER UPDATE ON booking
  FOR EACH ROW EXECUTE FUNCTION realkost_booking_status_audit();
