-- Data referensi satu-satunya yang dibawa ke database baru: katalog fasilitas (bukan data pribadi).
-- Sama dengan isi tabel facility di realkost_dev setelah migrasi 0005.
INSERT INTO public.facility (facility_id, facility_name, facility_type) VALUES
  ('001', 'AC', 'Room'),
  ('002', 'WiFi 100 Mbps', 'Public'),
  ('003', 'Kamar Mandi Dalam', 'Room'),
  ('004', 'Kasur Springbed', 'Room'),
  ('005', 'Lemari Pakaian', 'Room'),
  ('006', 'Meja Belajar', 'Room'),
  ('007', 'Dapur Bersama', 'Public'),
  ('008', 'Parkir Motor Luas', 'Public'),
  ('009', 'Water Heater', 'Room'),
  ('010', 'CCTV 24 Jam', 'Public'),
  ('011', 'Kamar Mandi Luar', 'Room'),
  ('012', 'Kipas Angin', 'Room'),
  ('013', 'Jendela', 'Room'),
  ('014', 'Laundry', 'Public'),
  ('015', 'Akses 24 Jam', 'Public'),
  ('016', 'Ruang Tamu Bersama', 'Public'),
  ('017', 'Mushola', 'Public');
SELECT pg_catalog.setval('public.facility_id_seq', 18, false);
