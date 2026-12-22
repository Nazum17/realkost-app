ALTER TABLE roomphoto DROP CONSTRAINT IF EXISTS roomphoto_credit_len_chk;
ALTER TABLE roomphoto DROP COLUMN IF EXISTS credit;
