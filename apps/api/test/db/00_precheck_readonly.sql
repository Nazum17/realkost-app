-- Pemeriksaan sebelum migrasi M01–M04. HANYA MEMBACA.
-- Jalankan dengan PGOPTIONS="-c default_transaction_read_only=on" agar server menolak perintah tulis apa pun.
\echo '== mode read-only?'
SHOW default_transaction_read_only;
\echo '== 1. ID non-numerik / panjang ID (M01)'
SELECT 'owner' t, count(*) FILTER (WHERE owner_id !~ '^[0-9]+$') non_numeric, max(owner_id::int) FILTER (WHERE owner_id ~ '^[0-9]+$') max_id FROM owner
UNION ALL SELECT 'customer', count(*) FILTER (WHERE cust_id !~ '^[0-9]+$'), max(cust_id::int) FILTER (WHERE cust_id ~ '^[0-9]+$') FROM customer
UNION ALL SELECT 'boardinghouse', count(*) FILTER (WHERE b_house_id !~ '^[0-9]+$'), max(b_house_id::int) FILTER (WHERE b_house_id ~ '^[0-9]+$') FROM boardinghouse
UNION ALL SELECT 'room', count(*) FILTER (WHERE room_id !~ '^[0-9]+$'), max(room_id::int) FILTER (WHERE room_id ~ '^[0-9]+$') FROM room
UNION ALL SELECT 'facility', count(*) FILTER (WHERE facility_id !~ '^[0-9]+$'), max(facility_id::int) FILTER (WHERE facility_id ~ '^[0-9]+$') FROM facility
UNION ALL SELECT 'booking', count(*) FILTER (WHERE booking_id !~ '^[0-9]+$'), max(booking_id::int) FILTER (WHERE booking_id ~ '^[0-9]+$') FROM booking
UNION ALL SELECT 'payment', count(*) FILTER (WHERE payment_id !~ '^[0-9]+$'), max(payment_id::int) FILTER (WHERE payment_id ~ '^[0-9]+$') FROM payment
UNION ALL SELECT 'customerreview', count(*) FILTER (WHERE review_id !~ '^[0-9]+$'), max(review_id::int) FILTER (WHERE review_id ~ '^[0-9]+$') FROM customerreview;
\echo '== roomphoto sequence vs max'
SELECT (SELECT last_value FROM roomphoto_photo_id_seq) seq_last, (SELECT is_called FROM roomphoto_photo_id_seq) called, (SELECT max(photo_id) FROM roomphoto) max_photo;
\echo '== 2. FK bernilai NULL (M02)'
SELECT 'boardinghouse.owner_id' col, count(*) FROM boardinghouse WHERE owner_id IS NULL
UNION ALL SELECT 'room.b_house_id', count(*) FROM room WHERE b_house_id IS NULL
UNION ALL SELECT 'booking.room_id', count(*) FROM booking WHERE room_id IS NULL
UNION ALL SELECT 'booking.cust_id', count(*) FROM booking WHERE cust_id IS NULL
UNION ALL SELECT 'payment.booking_id', count(*) FROM payment WHERE booking_id IS NULL;
\echo '== review: konsistensi cust/kos dengan booking-nya'
SELECT count(*) AS review_mismatch FROM customerreview r JOIN booking b ON b.booking_id=r.booking_id JOIN room rm ON rm.room_id=b.room_id
WHERE r.cust_id <> b.cust_id OR r.b_house_id <> rm.b_house_id;
\echo '== payment per booking'
SELECT booking_id, count(*) FROM payment GROUP BY 1 HAVING count(*)>1;
\echo '== 3. kolom yang akan ditambahkan sudah ada? (M03/M04)'
SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND column_name IN ('created_at','updated_at','deleted_at','email_verified_at','account_status');
SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('admin','email_registry','auth_session','auth_token','realkost_migration');
\echo '== 4. email: ganda dalam & lintas tabel (lower+trim) (M04)'
WITH e AS (SELECT 'owner' t, owner_id id, owner_email raw FROM owner UNION ALL SELECT 'customer', cust_id, cust_email FROM customer)
SELECT lower(btrim(raw)) email, count(*), string_agg(t||':'||id, ', ') FROM e GROUP BY 1 HAVING count(*)>1;
\echo '== email: tidak ternormalisasi / format / panjang'
WITH e AS (SELECT 'owner' t, owner_email raw FROM owner UNION ALL SELECT 'customer', cust_email FROM customer)
SELECT count(*) total, count(*) FILTER (WHERE raw <> lower(btrim(raw))) not_normalized,
  count(*) FILTER (WHERE raw !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') bad_format, max(length(raw)) max_len FROM e;
\echo '== password: panjang & apakah sudah hash'
SELECT 'owner' t, max(length(owner_password)) max_len, count(*) FILTER (WHERE owner_password LIKE '$argon2%') hashed FROM owner
UNION ALL SELECT 'customer', max(length(cust_password)), count(*) FILTER (WHERE cust_password LIKE '$argon2%') FROM customer;
\echo '== ekstensi & versi'
SELECT version(); SELECT extname FROM pg_extension;
\echo '== trigger & fungsi yang ada'
SELECT tgname, tgrelid::regclass FROM pg_trigger WHERE NOT tgisinternal;
\echo '== FK saat ini'
SELECT conname, conrelid::regclass, confdeltype, confupdtype FROM pg_constraint WHERE contype='f' ORDER BY 2,1;
