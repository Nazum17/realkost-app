-- 0013: tautan sumber foto.
-- Atribusi Creative Commons sebaiknya menautkan halaman sumber foto. Kolom baru, boleh kosong;
-- tidak mengubah baris yang sudah ada. NULL = tanpa tautan (mis. foto milik pemilik kos).
ALTER TABLE roomphoto ADD COLUMN credit_url text;
ALTER TABLE roomphoto ADD CONSTRAINT roomphoto_credit_url_chk
  CHECK (credit_url IS NULL OR (credit_url ~ '^https://[^\s]+$' AND char_length(credit_url) <= 500));
