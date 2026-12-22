-- =====================================================================
-- M02 (DOWN) — mengembalikan FK, NOT NULL, dan indeks persis seperti dump asli.
-- Data tidak berubah.
-- =====================================================================

DROP INDEX boardinghouse_owner_id_idx;
DROP INDEX room_b_house_id_idx;
DROP INDEX booking_room_id_idx;
DROP INDEX booking_cust_id_idx;
DROP INDEX payment_booking_id_idx;
DROP INDEX customerreview_cust_id_idx;
DROP INDEX customerreview_b_house_id_idx;
DROP INDEX roomphoto_b_house_id_idx;
DROP INDEX roomphoto_room_id_idx;
DROP INDEX roomfacility_facility_id_idx;

ALTER TABLE boardinghouse
  DROP CONSTRAINT fk_b_house_owner,
  ADD  CONSTRAINT fk_b_house_owner FOREIGN KEY (owner_id)
       REFERENCES owner (owner_id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE room
  DROP CONSTRAINT fk_room_boardinghouse,
  ADD  CONSTRAINT fk_room_boardinghouse FOREIGN KEY (b_house_id)
       REFERENCES boardinghouse (b_house_id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE booking
  DROP CONSTRAINT fk_booking_room,
  ADD  CONSTRAINT fk_booking_room FOREIGN KEY (room_id)
       REFERENCES room (room_id) ON UPDATE CASCADE ON DELETE CASCADE,
  DROP CONSTRAINT fk_cust_id,
  ADD  CONSTRAINT fk_cust_id FOREIGN KEY (cust_id)
       REFERENCES customer (cust_id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE payment
  DROP CONSTRAINT fk_payment_booking,
  ADD  CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id)
       REFERENCES booking (booking_id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE customerreview
  DROP CONSTRAINT fk_review_booking,
  ADD  CONSTRAINT fk_review_booking FOREIGN KEY (booking_id)
       REFERENCES booking (booking_id) ON DELETE CASCADE,
  DROP CONSTRAINT fk_review_cust,
  ADD  CONSTRAINT fk_review_cust FOREIGN KEY (cust_id)
       REFERENCES customer (cust_id) ON DELETE CASCADE,
  DROP CONSTRAINT fk_review_bhouse,
  ADD  CONSTRAINT fk_review_bhouse FOREIGN KEY (b_house_id)
       REFERENCES boardinghouse (b_house_id) ON DELETE CASCADE;

ALTER TABLE boardinghouse ALTER COLUMN owner_id   DROP NOT NULL;
ALTER TABLE room          ALTER COLUMN b_house_id DROP NOT NULL;
ALTER TABLE booking       ALTER COLUMN room_id    DROP NOT NULL;
ALTER TABLE booking       ALTER COLUMN cust_id    DROP NOT NULL;
ALTER TABLE payment       ALTER COLUMN booking_id DROP NOT NULL;
