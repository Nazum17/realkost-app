-- 0014: foto profil penyewa.
-- Dua kolom baru, boleh kosong (NULL = avatar bawaan berupa inisial). Baris yang ada tidak berubah.
-- avatar_key = kunci berkas di penyimpanan foto (Cloudinary/lokal), dipakai untuk menghapus berkas lama.
ALTER TABLE customer ADD COLUMN avatar_url text;
ALTER TABLE customer ADD COLUMN avatar_key text;
ALTER TABLE customer ADD CONSTRAINT customer_avatar_pair_chk CHECK ((avatar_url IS NULL) = (avatar_key IS NULL));
ALTER TABLE customer ADD CONSTRAINT customer_avatar_url_chk CHECK (avatar_url IS NULL OR char_length(avatar_url) BETWEEN 1 AND 500);
ALTER TABLE customer ADD CONSTRAINT customer_avatar_key_chk
  CHECK (avatar_key IS NULL OR avatar_key ~ '^avatars/customer/[0-9]{1,10}/[0-9a-f-]{36}$');
