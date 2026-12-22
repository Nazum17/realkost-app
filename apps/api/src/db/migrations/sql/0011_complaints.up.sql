-- =====================================================================
-- 0011 — Pengaduan penghuni + penanda data contoh
--   * complaint        : pengaduan dari penghuni (booking Active) ke pemilik kos.
--   * complaint_update : riwayat tanggapan, perubahan status, dan tanggal tindak lanjut (append-only).
--   * boardinghouse.is_sample : true = kos contoh/demo, bukan kos nyata (ditampilkan berlabel di UI).
-- Aturan status (dijaga trigger, bukan hanya API):
--   pemilik : Open → InProgress → Resolved (atau Open → Resolved); boleh mengatur tanggal tindak lanjut.
--   penyewa : Resolved → Open (dibuka lagi) atau Resolved/Open → Closed (selesai/dibatalkan).
--   admin   : boleh mengubah ke status mana pun kecuali dari Closed (mediasi).
--   Closed bersifat final.
-- "Tindak lanjut terlambat" = follow_up_date < hari ini dan status Open/InProgress (dihitung saat dibaca).
-- =====================================================================

ALTER TABLE boardinghouse ADD COLUMN is_sample boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN boardinghouse.is_sample IS 'true = kos contoh/demo, bukan kos nyata.';

CREATE TABLE complaint (
  complaint_id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id       varchar(10) NOT NULL REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  cust_id          varchar(10) NOT NULL REFERENCES customer (cust_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  b_house_id       varchar(10) NOT NULL REFERENCES boardinghouse (b_house_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  owner_id         varchar(10) NOT NULL REFERENCES owner (owner_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  category         varchar(20) NOT NULL CHECK (category IN ('facility', 'cleanliness', 'security', 'utility', 'internet', 'noise', 'other')),
  title            varchar(120) NOT NULL CHECK (length(btrim(title)) >= 5),
  description      text NOT NULL CHECK (length(btrim(description)) BETWEEN 10 AND 3000),
  priority         varchar(10) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  complaint_status varchar(12) NOT NULL DEFAULT 'Open' CHECK (complaint_status IN ('Open', 'InProgress', 'Resolved', 'Closed')),
  follow_up_date   date,
  resolved_at      timestamptz,
  closed_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT complaint_resolved_chk CHECK ((complaint_status = 'Resolved') = (resolved_at IS NOT NULL) OR complaint_status = 'Closed'),
  CONSTRAINT complaint_closed_chk CHECK ((complaint_status = 'Closed') = (closed_at IS NOT NULL))
);
CREATE INDEX complaint_owner_idx ON complaint (owner_id, complaint_status, created_at DESC);
CREATE INDEX complaint_cust_idx ON complaint (cust_id, created_at DESC);
CREATE INDEX complaint_open_idx ON complaint (complaint_status, follow_up_date) WHERE complaint_status IN ('Open', 'InProgress');
CREATE TRIGGER complaint_touch_updated_at BEFORE UPDATE ON complaint FOR EACH ROW EXECUTE FUNCTION realkost_touch_updated_at();

COMMENT ON TABLE complaint IS 'Pengaduan penghuni (booking Active) kepada pemilik kos, dengan status dan tanggal tindak lanjut.';

CREATE FUNCTION realkost_complaint_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b record;
BEGIN
  SELECT bk.cust_id, bk.booking_status, r.b_house_id, h.owner_id INTO b
  FROM booking bk JOIN room r ON r.room_id = bk.room_id JOIN boardinghouse h ON h.b_house_id = r.b_house_id
  WHERE bk.booking_id = NEW.booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking tidak ditemukan.' USING ERRCODE = 'P0001';
  END IF;
  IF realkost_actor_type() = 'customer' AND realkost_actor_id() IS DISTINCT FROM b.cust_id THEN
    RAISE EXCEPTION 'Pengaduan hanya bisa dibuat oleh penghuni kamar itu.' USING ERRCODE = 'P0001';
  ELSIF realkost_actor_type() NOT IN ('customer', 'system') THEN
    RAISE EXCEPTION 'Pengaduan dibuat oleh penghuni.' USING ERRCODE = 'P0001';
  END IF;
  IF b.booking_status <> 'Active' THEN
    RAISE EXCEPTION 'Pengaduan hanya untuk sewa yang sedang berjalan.' USING ERRCODE = 'P0001';
  END IF;
  -- Pihak terkait diambil dari booking, bukan dari klien.
  NEW.cust_id := b.cust_id;
  NEW.b_house_id := b.b_house_id;
  NEW.owner_id := b.owner_id;
  NEW.complaint_status := 'Open';
  NEW.resolved_at := NULL;
  NEW.closed_at := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER complaint_before_insert BEFORE INSERT ON complaint
  FOR EACH ROW EXECUTE FUNCTION realkost_complaint_before_insert();

CREATE FUNCTION realkost_complaint_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor text := realkost_actor_type();
  who text := realkost_actor_id();
BEGIN
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.cust_id IS DISTINCT FROM OLD.cust_id
     OR NEW.b_house_id IS DISTINCT FROM OLD.b_house_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.category IS DISTINCT FROM OLD.category OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.description IS DISTINCT FROM OLD.description OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Isi pengaduan tidak bisa diubah; tambahkan tanggapan.' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.complaint_status = 'Closed' THEN
    RAISE EXCEPTION 'Pengaduan sudah ditutup.' USING ERRCODE = 'P0001';
  END IF;
  IF actor = 'customer' AND who IS DISTINCT FROM OLD.cust_id
     OR actor = 'owner' AND who IS DISTINCT FROM OLD.owner_id
     OR actor NOT IN ('customer', 'owner', 'admin', 'system') THEN
    RAISE EXCEPTION 'Bukan pihak pengaduan ini.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.complaint_status IS DISTINCT FROM OLD.complaint_status THEN
    IF actor = 'owner' AND NOT (
         (OLD.complaint_status = 'Open' AND NEW.complaint_status IN ('InProgress', 'Resolved'))
      OR (OLD.complaint_status = 'InProgress' AND NEW.complaint_status = 'Resolved')) THEN
      RAISE EXCEPTION 'Pemilik hanya bisa memproses atau menyelesaikan pengaduan.' USING ERRCODE = 'P0001';
    END IF;
    IF actor = 'customer' AND NOT (
         (OLD.complaint_status = 'Resolved' AND NEW.complaint_status IN ('Open', 'Closed'))
      OR (OLD.complaint_status = 'Open' AND NEW.complaint_status = 'Closed')) THEN
      RAISE EXCEPTION 'Penghuni hanya bisa membuka lagi atau menutup pengaduan yang sudah ditangani.' USING ERRCODE = 'P0001';
    END IF;
    NEW.resolved_at := CASE WHEN NEW.complaint_status = 'Resolved' THEN now()
                            WHEN NEW.complaint_status = 'Closed' THEN OLD.resolved_at ELSE NULL END;
    NEW.closed_at := CASE WHEN NEW.complaint_status = 'Closed' THEN now() ELSE NULL END;
  ELSE
    NEW.resolved_at := OLD.resolved_at;
    NEW.closed_at := OLD.closed_at;
  END IF;
  IF NEW.follow_up_date IS DISTINCT FROM OLD.follow_up_date AND actor = 'customer' THEN
    RAISE EXCEPTION 'Tanggal tindak lanjut diatur pemilik.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER complaint_before_update BEFORE UPDATE ON complaint
  FOR EACH ROW EXECUTE FUNCTION realkost_complaint_before_update();
CREATE TRIGGER complaint_block_delete BEFORE DELETE ON complaint
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();

CREATE TABLE complaint_update (
  update_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  complaint_id   bigint NOT NULL REFERENCES complaint (complaint_id) ON DELETE CASCADE,
  author_type    varchar(10) NOT NULL CHECK (author_type IN ('customer', 'owner', 'admin', 'system')),
  author_id      varchar(10),
  message        text CHECK (message IS NULL OR length(btrim(message)) BETWEEN 1 AND 2000),
  status_from    varchar(12),
  status_to      varchar(12) CHECK (status_to IS NULL OR status_to IN ('Open', 'InProgress', 'Resolved', 'Closed')),
  follow_up_date date,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT complaint_update_content_chk CHECK (message IS NOT NULL OR status_to IS NOT NULL OR follow_up_date IS NOT NULL)
);
CREATE INDEX complaint_update_idx ON complaint_update (complaint_id, update_id);

CREATE FUNCTION realkost_complaint_update_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Penulis diambil dari aktor transaksi; klien tidak bisa mengaku sebagai pihak lain.
  NEW.author_type := CASE WHEN realkost_actor_type() IN ('customer', 'owner', 'admin') THEN realkost_actor_type() ELSE 'system' END;
  NEW.author_id := realkost_actor_id();
  IF NEW.author_type = 'customer' AND NOT EXISTS (SELECT 1 FROM complaint WHERE complaint_id = NEW.complaint_id AND cust_id = NEW.author_id)
     OR NEW.author_type = 'owner' AND NOT EXISTS (SELECT 1 FROM complaint WHERE complaint_id = NEW.complaint_id AND owner_id = NEW.author_id) THEN
    RAISE EXCEPTION 'Bukan pihak pengaduan ini.' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER complaint_update_before_insert BEFORE INSERT ON complaint_update
  FOR EACH ROW EXECUTE FUNCTION realkost_complaint_update_before_insert();
CREATE TRIGGER complaint_update_append_only BEFORE UPDATE OR DELETE ON complaint_update
  FOR EACH ROW EXECUTE FUNCTION realkost_append_only();

COMMENT ON TABLE complaint_update IS 'Riwayat tanggapan pengaduan (append-only): pesan, perubahan status, tanggal tindak lanjut.';
