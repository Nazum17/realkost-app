DROP TABLE IF EXISTS complaint_update;
DROP FUNCTION IF EXISTS realkost_complaint_update_before_insert();
DROP TABLE IF EXISTS complaint;
DROP FUNCTION IF EXISTS realkost_complaint_before_update();
DROP FUNCTION IF EXISTS realkost_complaint_before_insert();
ALTER TABLE boardinghouse DROP COLUMN IF EXISTS is_sample;
