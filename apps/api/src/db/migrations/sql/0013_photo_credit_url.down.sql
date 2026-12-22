ALTER TABLE roomphoto DROP CONSTRAINT IF EXISTS roomphoto_credit_url_chk;
ALTER TABLE roomphoto DROP COLUMN IF EXISTS credit_url;
