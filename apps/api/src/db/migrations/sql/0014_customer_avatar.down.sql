ALTER TABLE customer DROP CONSTRAINT IF EXISTS customer_avatar_key_chk;
ALTER TABLE customer DROP CONSTRAINT IF EXISTS customer_avatar_url_chk;
ALTER TABLE customer DROP CONSTRAINT IF EXISTS customer_avatar_pair_chk;
ALTER TABLE customer DROP COLUMN IF EXISTS avatar_key;
ALTER TABLE customer DROP COLUMN IF EXISTS avatar_url;
