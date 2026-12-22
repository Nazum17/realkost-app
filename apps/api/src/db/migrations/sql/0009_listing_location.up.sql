-- 0009 — Titik lokasi kos (fitur kos terdekat & link Google Maps).
--
-- latitude/longitude opsional; keduanya diisi atau keduanya kosong. Batas wilayah Indonesia
-- ditegakkan aplikasi (Zod); database hanya menjaga rentang koordinat yang sah.
-- Trigger 0005 diperluas: perubahan titik oleh pemilik = perubahan isi (listing tayang ditinjau ulang).

ALTER TABLE boardinghouse
  ADD COLUMN latitude  numeric(9,6),
  ADD COLUMN longitude numeric(9,6),
  ADD CONSTRAINT boardinghouse_coords_pair_chk CHECK ((latitude IS NULL) = (longitude IS NULL)),
  ADD CONSTRAINT boardinghouse_coords_range_chk CHECK (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180);

COMMENT ON COLUMN boardinghouse.latitude IS 'Lintang titik pintu masuk kos (WGS84), ditandai pemilik di peta.';
COMMENT ON COLUMN boardinghouse.longitude IS 'Bujur titik pintu masuk kos (WGS84), ditandai pemilik di peta.';

CREATE OR REPLACE FUNCTION realkost_listing_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
  location_changed boolean :=
       NEW.latitude  IS DISTINCT FROM OLD.latitude
    OR NEW.longitude IS DISTINCT FROM OLD.longitude;
  content_changed boolean :=
      (NEW.place_name IS DISTINCT FROM OLD.place_name
    OR NEW.address    IS DISTINCT FROM OLD.address
    OR NEW.city       IS DISTINCT FROM OLD.city
    OR NEW.district   IS DISTINCT FROM OLD.district
    OR NEW.house_type IS DISTINCT FROM OLD.house_type
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.rules      IS DISTINCT FROM OLD.rules
    OR NEW.extra_info IS DISTINCT FROM OLD.extra_info)
    -- Titik lokasi termasuk isi listing, KECUALI bila diubah oleh sistem (pengisian data demo):
    -- pemilik yang memindahkan titik tetap memicu tinjauan ulang.
    OR (location_changed AND actor <> 'system');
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
