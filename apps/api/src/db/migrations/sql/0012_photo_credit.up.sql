-- 0012: kredit foto.
-- Foto contoh berlisensi Creative Commons (CC BY / CC BY-SA) wajib mencantumkan nama pembuat,
-- sumber, dan lisensinya. Kolom ini menyimpan satu baris kredit yang ditampilkan di galeri.
-- NULL = foto milik pemilik kos sendiri (tanpa kredit).
ALTER TABLE roomphoto ADD COLUMN credit text;
ALTER TABLE roomphoto ADD CONSTRAINT roomphoto_credit_len_chk CHECK (credit IS NULL OR char_length(credit) BETWEEN 1 AND 200);
