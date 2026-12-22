-- Rollback 0015. Catatan audit yang sudah tertulis tetap ada (append-only).
DROP TRIGGER IF EXISTS booking_status_audit ON booking;
DROP FUNCTION IF EXISTS realkost_booking_status_audit();
DROP TRIGGER IF EXISTS room_change_audit ON room;
DROP FUNCTION IF EXISTS realkost_room_audit();
DROP TRIGGER IF EXISTS boardinghouse_change_audit ON boardinghouse;
DROP FUNCTION IF EXISTS realkost_listing_change_audit();
DROP FUNCTION IF EXISTS realkost_listing_audit_view(boardinghouse);
DROP FUNCTION IF EXISTS realkost_audit_changes(jsonb, jsonb, text[]);
DROP TRIGGER IF EXISTS booking_before_insert_archived ON booking;
DROP FUNCTION IF EXISTS realkost_booking_archived_guard();
ALTER TABLE boardinghouse
  DROP COLUMN IF EXISTS simulated_fields,
  DROP COLUMN IF EXISTS source_url,
  DROP COLUMN IF EXISTS source_note,
  DROP COLUMN IF EXISTS archive_reason,
  DROP COLUMN IF EXISTS archived_at;
ALTER TABLE room DROP COLUMN IF EXISTS room_type;
